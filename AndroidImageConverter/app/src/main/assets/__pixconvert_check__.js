
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

// STATE
let files = [];
let selected = new Set();
let converted = [];
let outputFmt = 'jpeg';
let pageSizeFmt = 'a4';
let pdf2imgFmt = 'jpeg';
let pdfDoc = null;
let removedPages = new Set();
let mergeFiles = [];
let gallery = [];
let pdfQueueFiles = [];
let pdf2imgResults = [];
let pdf2imgZipBlob = null;
let pdf2imgSource = null;
let pickerTarget = 'files';
const PDF_QUEUE_SESSION_KEY = 'pdf_img_queue';
let editorState = {
  index: -1,
  image: null,
  points: [],
  filter: 'original',
  queue: [],
  queuePosition: -1,
  activeHandle: -1,
  dragMode: '',
  lastPoint: null,
  canvas: null,
  ctx: null
};

function setStoredValue(key, value) {
  try { localStorage.setItem(key, value); } catch(e) {}
}

function getStoredValue(key, fallback='') {
  try { return localStorage.getItem(key) || fallback; } catch(e) { return fallback; }
}

// UTILS
function toast(msg, color='#22d3a5') {
  const t = document.getElementById('toast');
  t.textContent = msg; t.style.background = color; t.style.display = 'block';
  setTimeout(() => t.style.display = 'none', 2500);
}

function showProgress(id, pct, label) {
  const wrap = document.getElementById(id+'-wrap') || document.getElementById('prog-wrap');
  const fill = document.getElementById(id+'-fill') || document.getElementById('prog-fill');
  const lbl  = document.getElementById(id+'-label') || document.getElementById('prog-label');
  if(wrap) wrap.style.display = 'block';
  if(fill) fill.style.width = pct + '%';
  if(lbl && label) lbl.textContent = label;
}

function hideProgress(id) {
  const wrap = document.getElementById(id+'-wrap') || document.getElementById('prog-wrap');
  if(wrap) setTimeout(()=>wrap.style.display='none', 800);
}

function fmtSize(bytes) {
  if(bytes < 1024) return bytes + ' B';
  if(bytes < 1024*1024) return (bytes/1024).toFixed(0) + ' KB';
  return (bytes/1024/1024).toFixed(1) + ' MB';
}

function dataURLtoBlob(dataURL) {
  const arr = dataURL.split(','), mime = arr[0].match(/:(.*?);/)[1];
  const bstr = atob(arr[1]); let n = bstr.length;
  const u8arr = new Uint8Array(n);
  while(n--) u8arr[n] = bstr.charCodeAt(n);
  return new Blob([u8arr], {type: mime});
}

function fileToDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('File read failed'));
    reader.readAsDataURL(file);
  });
}

function setNativeSessionValue(key, value) {
  if(window.AndroidPicker && typeof window.AndroidPicker.setSessionValue === 'function') {
    window.AndroidPicker.setSessionValue(key, value);
  }
}

function setNativePickerTarget(target) {
  if(window.AndroidPicker && typeof window.AndroidPicker.setPickerTarget === 'function') {
    window.AndroidPicker.setPickerTarget(target);
  }
}

function getNativeSessionValue(key) {
  if(window.AndroidPicker && typeof window.AndroidPicker.getSessionValue === 'function') {
    return window.AndroidPicker.getSessionValue(key) || '';
  }
  return '';
}

function removeNativeSessionValue(key) {
  if(window.AndroidPicker && typeof window.AndroidPicker.removeSessionValue === 'function') {
    window.AndroidPicker.removeSessionValue(key);
  }
}

function buildPdfQueueEntry(item) {
  if(!item || !(item.dataUrl || item.file)) return null;
  const file = item.file || new File([dataURLtoBlob(item.dataUrl)], item.name, { type: item.type || 'image/jpeg' });
  return {
    name: item.name || file.name,
    type: item.type || file.type || 'image/jpeg',
    size: item.size || file.size || 0,
    dataUrl: item.dataUrl || '',
    file
  };
}

async function persistPdfQueueFilesFallback() {
  try {
    const stored = await Promise.all(pdfQueueFiles.map(async file => ({
      name: file.file.name,
      type: file.file.type || 'image/jpeg',
      size: file.file.size || 0,
      dataUrl: await fileToDataURL(file.file)
    })));
    const serialized = JSON.stringify(stored);
    localStorage.setItem('pix_pdf_queue', serialized);
    setNativeSessionValue(PDF_QUEUE_SESSION_KEY, serialized);
  } catch(e) {}
}

function syncNativePdfQueueNames() {
  if(window.AndroidPicker && typeof window.AndroidPicker.syncPdfImageQueueNames === 'function') {
    window.AndroidPicker.syncPdfImageQueueNames(JSON.stringify(pdfQueueFiles.map(item => item.name)));
  }
}

function persistPdfQueueFiles() {
  try {
    const stored = pdfQueueFiles
      .filter(item => item && item.dataUrl)
      .map(item => ({
        name: item.name,
        type: item.type,
        size: item.size,
        dataUrl: item.dataUrl
      }));
    if(stored.length === pdfQueueFiles.length) {
      const serialized = JSON.stringify(stored);
      localStorage.setItem('pix_pdf_queue', serialized);
      setNativeSessionValue(PDF_QUEUE_SESSION_KEY, serialized);
      syncNativePdfQueueNames();
      return;
    }
  } catch(e) {}
  persistPdfQueueFilesFallback();
  syncNativePdfQueueNames();
}

function restorePdfQueueFiles() {
  try {
    let raw = '';
    if(window.AndroidPicker && typeof window.AndroidPicker.getPdfImageQueuePayload === 'function') {
      raw = window.AndroidPicker.getPdfImageQueuePayload() || '';
    }
    if(!raw) raw = getNativeSessionValue(PDF_QUEUE_SESSION_KEY) || localStorage.getItem('pix_pdf_queue') || '';
    if(!raw) return;
    const stored = JSON.parse(raw);
    pdfQueueFiles = stored.map(buildPdfQueueEntry).filter(Boolean);
  } catch(e) {
    pdfQueueFiles = [];
  }
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function isImageFile(file) {
  return !!(file && file.type && file.type.startsWith('image/'));
}

function pointInPolygon(point, polygon) {
  let inside = false;
  for(let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x, yi = polygon[i].y;
    const xj = polygon[j].x, yj = polygon[j].y;
    const intersect = ((yi > point.y) !== (yj > point.y))
      && (point.x < (xj - xi) * (point.y - yi) / ((yj - yi) || 1) + xi);
    if(intersect) inside = !inside;
  }
  return inside;
}

function applyFilterToImageData(imageData, filterName) {
  const data = imageData.data;
  for(let i = 0; i < data.length; i += 4) {
    let r = data[i];
    let g = data[i + 1];
    let b = data[i + 2];
    if(filterName === 'enhanced') {
      r = clamp((r - 128) * 1.18 + 138, 0, 255);
      g = clamp((g - 128) * 1.12 + 132, 0, 255);
      b = clamp((b - 128) * 1.08 + 128, 0, 255);
    } else if(filterName === 'grayscale') {
      const gray = 0.299 * r + 0.587 * g + 0.114 * b;
      r = g = b = gray;
    } else if(filterName === 'bw') {
      const mono = (0.299 * r + 0.587 * g + 0.114 * b) > 140 ? 255 : 0;
      r = g = b = mono;
    } else if(filterName === 'warm') {
      r = clamp(r * 1.12 + 8, 0, 255);
      g = clamp(g * 1.02 + 3, 0, 255);
      b = clamp(b * 0.88, 0, 255);
    }
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
  }
  return imageData;
}

function applyFilterOnContext(ctx, width, height, filterName) {
  if(filterName === 'original') return;
  const imageData = ctx.getImageData(0, 0, width, height);
  ctx.putImageData(applyFilterToImageData(imageData, filterName), 0, 0);
}

function resetEditorPolygon() {
  if(!editorState.canvas) return;
  const w = editorState.canvas.width;
  const h = editorState.canvas.height;
  const pad = Math.max(20, Math.round(Math.min(w, h) * 0.14));
  editorState.points = [
    { x: pad, y: pad },
    { x: w - pad, y: Math.round(pad * 0.88) },
    { x: w - Math.round(pad * 0.9), y: h - pad },
    { x: Math.round(pad * 1.08), y: h - Math.round(pad * 0.88) }
  ];
  renderEditorCanvas();
}

function getSelectedImageIndices() {
  return [...selected]
    .filter(index => isImageFile(files[index]))
    .sort((a, b) => a - b);
}

function updateEditorMeta() {
  const sub = document.getElementById('editor-subtext');
  const nextBtn = document.getElementById('editor-next-btn');
  if(!sub || !nextBtn) return;
  const hasQueue = editorState.queue.length > 1 && editorState.queuePosition >= 0;
  const remaining = hasQueue ? (editorState.queue.length - editorState.queuePosition - 1) : 0;
  sub.textContent = hasQueue
    ? `Selected ${editorState.queuePosition + 1}/${editorState.queue.length} image. 4 corners drag karo aur filter apply karo.`
    : '4 corners drag karo aur shape apne hisaab se set karo';
  nextBtn.style.display = remaining > 0 ? 'flex' : 'none';
  nextBtn.textContent = remaining > 0 ? `Use & Next (${remaining})` : 'Use & Next';
}

function setEditorFilter(el, value) {
  const parent = document.getElementById('editor-filter-grid');
  parent.querySelectorAll('.fmt-chip').forEach(chip => chip.classList.remove('active'));
  el.classList.add('active');
  editorState.filter = value;
  renderEditorCanvas();
}

function setEditorFilterByValue(value) {
  const chip = [...document.querySelectorAll('#editor-filter-grid .fmt-chip')].find(item => (item.getAttribute('onclick') || '').includes(`'${value}'`));
  if(chip) setEditorFilter(chip, value);
}

function openSelectedEditor() {
  const indices = getSelectedImageIndices().length
    ? getSelectedImageIndices()
    : files
        .map((file, index) => ({ file, index }))
        .filter(item => isImageFile(item.file))
        .map(item => item.index);
  if(!indices.length) {
    toast('Pehle images add karo, phir Edit Selected dabao.', '#ef4444');
    return;
  }
  openImageEditor(indices[0], indices, 0);
}

function openImageEditor(index, queue = [], queuePosition = -1) {
  const file = files[index];
  if(!isImageFile(file)) return;
  const modal = document.getElementById('editor-modal');
  const stage = document.querySelector('.editor-stage');
  const canvas = document.getElementById('editor-canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const img = new Image();
  const url = URL.createObjectURL(file);
  editorState.index = index;
  editorState.canvas = canvas;
  editorState.ctx = ctx;
  editorState.filter = 'original';
  editorState.queue = Array.isArray(queue) ? queue.slice() : [];
  editorState.queuePosition = queuePosition;
  editorState.activeHandle = -1;
  editorState.dragMode = '';
  editorState.lastPoint = null;
  modal.classList.add('active');
  updateEditorMeta();
  setEditorFilterByValue('original');
  img.onload = () => {
    const maxWidth = Math.max(220, stage.clientWidth - 6);
    const maxHeight = Math.max(260, Math.min(window.innerHeight * 0.48, 420));
    const scale = Math.min(maxWidth / img.naturalWidth, maxHeight / img.naturalHeight, 1);
    canvas.width = Math.max(180, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(180, Math.round(img.naturalHeight * scale));
    editorState.image = img;
    URL.revokeObjectURL(url);
    resetEditorPolygon();
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    toast('Image editor open nahi ho paaya', '#ef4444');
    closeImageEditor();
  };
  img.src = url;
}

function closeImageEditor() {
  document.getElementById('editor-modal').classList.remove('active');
  editorState.index = -1;
  editorState.image = null;
  editorState.points = [];
  editorState.queue = [];
  editorState.queuePosition = -1;
  editorState.activeHandle = -1;
  editorState.dragMode = '';
  editorState.lastPoint = null;
}

function renderEditorCanvas() {
  if(!editorState.image || !editorState.canvas || !editorState.ctx) return;
  const { canvas, ctx, image, points } = editorState;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  applyFilterOnContext(ctx, canvas.width, canvas.height, editorState.filter);

  ctx.save();
  ctx.fillStyle = 'rgba(4, 4, 12, 0.58)';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath();
  points.forEach((point, index) => {
    if(index === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  });
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = '#7c6ff7';
  ctx.lineWidth = 3;
  ctx.beginPath();
  points.forEach((point, index) => {
    if(index === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  });
  ctx.closePath();
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  points.forEach(point => {
    ctx.beginPath();
    ctx.arc(point.x, point.y, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#0a0a12';
    ctx.lineWidth = 2;
    ctx.stroke();
  });
  ctx.restore();
}

function getEditorPointerPosition(event) {
  const rect = editorState.canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * (editorState.canvas.width / rect.width),
    y: (event.clientY - rect.top) * (editorState.canvas.height / rect.height)
  };
}

function findEditorHandle(point) {
  return editorState.points.findIndex(handle => Math.hypot(handle.x - point.x, handle.y - point.y) <= 22);
}

function attachEditorCanvasEvents() {
  const canvas = document.getElementById('editor-canvas');
  canvas.addEventListener('pointerdown', event => {
    if(!editorState.image) return;
    const point = getEditorPointerPosition(event);
    const handleIndex = findEditorHandle(point);
    if(handleIndex >= 0) {
      editorState.activeHandle = handleIndex;
      editorState.dragMode = 'handle';
      canvas.setPointerCapture(event.pointerId);
      return;
    }
    if(pointInPolygon(point, editorState.points)) {
      editorState.dragMode = 'move';
      editorState.lastPoint = point;
      canvas.setPointerCapture(event.pointerId);
    }
  });

  canvas.addEventListener('pointermove', event => {
    if(!editorState.image || !editorState.dragMode) return;
    const point = getEditorPointerPosition(event);
    if(editorState.dragMode === 'handle' && editorState.activeHandle >= 0) {
      editorState.points[editorState.activeHandle] = {
        x: clamp(point.x, 0, editorState.canvas.width),
        y: clamp(point.y, 0, editorState.canvas.height)
      };
      renderEditorCanvas();
      return;
    }
    if(editorState.dragMode === 'move' && editorState.lastPoint) {
      const dx = point.x - editorState.lastPoint.x;
      const dy = point.y - editorState.lastPoint.y;
      const nextPoints = editorState.points.map(handle => ({ x: handle.x + dx, y: handle.y + dy }));
      const minX = Math.min(...nextPoints.map(handle => handle.x));
      const maxX = Math.max(...nextPoints.map(handle => handle.x));
      const minY = Math.min(...nextPoints.map(handle => handle.y));
      const maxY = Math.max(...nextPoints.map(handle => handle.y));
      const offsetX = minX < 0 ? -minX : (maxX > editorState.canvas.width ? editorState.canvas.width - maxX : 0);
      const offsetY = minY < 0 ? -minY : (maxY > editorState.canvas.height ? editorState.canvas.height - maxY : 0);
      editorState.points = nextPoints.map(handle => ({ x: handle.x + offsetX, y: handle.y + offsetY }));
      editorState.lastPoint = point;
      renderEditorCanvas();
    }
  });

  const stopDrag = () => {
    editorState.activeHandle = -1;
    editorState.dragMode = '';
    editorState.lastPoint = null;
  };
  canvas.addEventListener('pointerup', stopDrag);
  canvas.addEventListener('pointercancel', stopDrag);
}

async function applyImageEdit(openNext = false) {
  if(editorState.index < 0 || !editorState.image || !editorState.canvas) return;
  const image = editorState.image;
  const scaleX = image.naturalWidth / editorState.canvas.width;
  const scaleY = image.naturalHeight / editorState.canvas.height;
  const sourcePoints = editorState.points.map(point => ({
    x: point.x * scaleX,
    y: point.y * scaleY
  }));
  const minX = Math.max(0, Math.floor(Math.min(...sourcePoints.map(point => point.x))));
  const minY = Math.max(0, Math.floor(Math.min(...sourcePoints.map(point => point.y))));
  const maxX = Math.min(image.naturalWidth, Math.ceil(Math.max(...sourcePoints.map(point => point.x))));
  const maxY = Math.min(image.naturalHeight, Math.ceil(Math.max(...sourcePoints.map(point => point.y))));
  const outCanvas = document.createElement('canvas');
  outCanvas.width = Math.max(1, maxX - minX);
  outCanvas.height = Math.max(1, maxY - minY);
  const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });
  outCtx.save();
  outCtx.beginPath();
  sourcePoints.forEach((point, index) => {
    const x = point.x - minX;
    const y = point.y - minY;
    if(index === 0) outCtx.moveTo(x, y);
    else outCtx.lineTo(x, y);
  });
  outCtx.closePath();
  outCtx.clip();
  outCtx.drawImage(image, -minX, -minY);
  outCtx.restore();
  applyFilterOnContext(outCtx, outCanvas.width, outCanvas.height, editorState.filter);
  const blob = await new Promise(resolve => outCanvas.toBlob(resolve, 'image/png', 1));
  if(!blob) {
    toast('Edit save nahi ho paaya', '#ef4444');
    return;
  }
  const current = files[editorState.index];
  const name = current.name.replace(/\.[^.]+$/, '') + '_edit.png';
  files[editorState.index] = new File([blob], name, { type: 'image/png' });
  renderGrid();
  renderPdfImageQueue();
  const queue = editorState.queue.slice();
  const nextPosition = editorState.queuePosition + 1;
  const nextIndex = openNext && nextPosition >= 0 ? queue[nextPosition] : -1;
  const hasNext = openNext && nextPosition < queue.length && isImageFile(files[nextIndex]);
  if(hasNext) {
    openImageEditor(nextIndex, queue, nextPosition);
    toast('Edit apply ho gaya. Next image kholo.', '#22d3a5');
    return;
  }
  closeImageEditor();
  toast('Crop aur filter apply ho gaya!');
}

function triggerDownload(blob, filename) {
  if (window.AndroidDownloader && typeof window.AndroidDownloader.saveFile === 'function') {
    const reader = new FileReader();
    reader.onloadend = () => window.AndroidDownloader.saveFile(reader.result, filename, blob.type || 'application/octet-stream');
    reader.readAsDataURL(blob);
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
}

function downloadConverted(index) {
  const item = converted[index];
  if(!item) return;
  triggerDownload(item.blob, item.name);
}

// TABS
function switchTab(id, el) {
  document.querySelectorAll('.section').forEach(s => s.classList.remove('active'));
  document.getElementById(id).classList.add('active');
  document.querySelectorAll('.bn-item').forEach(b => b.classList.remove('active'));
  el.classList.add('active');
  setStoredValue('pix_active_section', id);
  if(id === 'sec-gallery') loadSavedFiles();
}

function pdfTab(el, id) {
  document.querySelectorAll('.tool-tab').forEach(t => t.classList.remove('active'));
  el.classList.add('active');
  document.querySelectorAll('#sec-pdf > div:not(.tool-tabs)').forEach(d => d.style.display = 'none');
  document.getElementById(id).style.display = 'block';
  setStoredValue('pix_active_pdf_tool', id);
}

function restoreStoredView() {
  const sectionId = getStoredValue('pix_active_section', 'sec-convert');
  const sectionButton = [...document.querySelectorAll('.bn-item')].find(item => (item.getAttribute('onclick') || '').includes(sectionId));
  if(sectionButton) {
    document.querySelectorAll('.section').forEach(s => s.classList.remove('active'));
    document.getElementById(sectionId).classList.add('active');
    document.querySelectorAll('.bn-item').forEach(b => b.classList.remove('active'));
    sectionButton.classList.add('active');
  }
  if(sectionId === 'sec-pdf') {
    const toolId = getStoredValue('pix_active_pdf_tool', 'pdf-img2pdf');
    const toolButton = [...document.querySelectorAll('.tool-tab')].find(item => (item.getAttribute('onclick') || '').includes(toolId));
    document.querySelectorAll('#sec-pdf > div:not(.tool-tabs)').forEach(d => d.style.display = 'none');
    const toolPanel = document.getElementById(toolId);
    if(toolPanel) toolPanel.style.display = 'block';
    document.querySelectorAll('.tool-tab').forEach(t => t.classList.remove('active'));
    if(toolButton) toolButton.classList.add('active');
  }
}

// FILE INPUT
function openCamera()  {
  pickerTarget = 'files';
  setStoredValue('pix_picker_target', pickerTarget);
  setNativePickerTarget(pickerTarget);
  if(window.AndroidPicker && typeof window.AndroidPicker.pickCamera === 'function') {
    window.AndroidPicker.pickCamera(); return;
  }
  document.getElementById('inp-camera').click();
}
function openGallery() {
  pickerTarget = 'files';
  setStoredValue('pix_picker_target', pickerTarget);
  setNativePickerTarget(pickerTarget);
  if(window.AndroidPicker && typeof window.AndroidPicker.pickGallery === 'function') {
    window.AndroidPicker.pickGallery(); return;
  }
  document.getElementById('inp-gallery').click();
}
function openFiles()   {
  pickerTarget = 'files';
  setStoredValue('pix_picker_target', pickerTarget);
  setNativePickerTarget(pickerTarget);
  if(window.AndroidPicker && typeof window.AndroidPicker.pickFiles === 'function') {
    window.AndroidPicker.pickFiles(); return;
  }
  document.getElementById('inp-files').click();
}
function showPdfImageImportPanel() {
  document.querySelectorAll('.section').forEach(section => section.classList.remove('active'));
  document.getElementById('sec-pdf').classList.add('active');
  document.querySelectorAll('.bn-item').forEach(item => item.classList.remove('active'));
  const pdfNav = [...document.querySelectorAll('.bn-item')].find(item => (item.getAttribute('onclick') || '').includes('sec-pdf'));
  if(pdfNav) pdfNav.classList.add('active');
  document.querySelectorAll('.tool-tab').forEach(tab => tab.classList.remove('active'));
  const img2pdfTab = [...document.querySelectorAll('.tool-tab')].find(tab => (tab.getAttribute('onclick') || '').includes('pdf-img2pdf'));
  if(img2pdfTab) img2pdfTab.classList.add('active');
  document.querySelectorAll('#sec-pdf > div:not(.tool-tabs)').forEach(panel => panel.style.display = 'none');
  const panel = document.getElementById('pdf-img2pdf');
  if(panel) panel.style.display = 'block';
}
function preparePdfImageImport() {
  setStoredValue('pix_active_section', 'sec-pdf');
  setStoredValue('pix_active_pdf_tool', 'pdf-img2pdf');
  showPdfImageImportPanel();
}
function openPdfImageCamera() {
  preparePdfImageImport();
  pickerTarget = 'pdf-img-files';
  setStoredValue('pix_picker_target', pickerTarget);
  setNativePickerTarget(pickerTarget);
  if(window.AndroidPicker && typeof window.AndroidPicker.clearSessionFiles === 'function') {
    window.AndroidPicker.clearSessionFiles();
  }
  if(window.AndroidPicker && typeof window.AndroidPicker.pickCamera === 'function') {
    window.AndroidPicker.pickCamera(); return;
  }
  document.getElementById('inp-camera').click();
}
function openPdfImageGallery() {
  preparePdfImageImport();
  pickerTarget = 'pdf-img-files';
  setStoredValue('pix_picker_target', pickerTarget);
  setNativePickerTarget(pickerTarget);
  if(window.AndroidPicker && typeof window.AndroidPicker.clearSessionFiles === 'function') {
    window.AndroidPicker.clearSessionFiles();
  }
  if(window.AndroidPicker && typeof window.AndroidPicker.pickGallery === 'function') {
    window.AndroidPicker.pickGallery(); return;
  }
  document.getElementById('inp-gallery').click();
}
function openPdfImageFiles() {
  preparePdfImageImport();
  pickerTarget = 'pdf-img-files';
  setStoredValue('pix_picker_target', pickerTarget);
  setNativePickerTarget(pickerTarget);
  if(window.AndroidPicker && typeof window.AndroidPicker.clearSessionFiles === 'function') {
    window.AndroidPicker.clearSessionFiles();
  }
  if(window.AndroidPicker && typeof window.AndroidPicker.pickFiles === 'function') {
    window.AndroidPicker.pickFiles(); return;
  }
  document.getElementById('inp-files').click();
}
function openPDF()     {
  pickerTarget = 'pdf-convert';
  setStoredValue('pix_picker_target', pickerTarget);
  setNativePickerTarget(pickerTarget);
  setStoredValue('pix_active_section', 'sec-pdf');
  setStoredValue('pix_active_pdf_tool', 'pdf-pdf2img');
  if(window.AndroidPicker && typeof window.AndroidPicker.clearSessionFiles === 'function') {
    window.AndroidPicker.clearSessionFiles();
  }
  if(window.AndroidPicker && typeof window.AndroidPicker.pickPdf === 'function') {
    window.AndroidPicker.pickPdf(); return;
  }
  document.getElementById('inp-pdf').click();
}
function openPDFRemove(){
  pickerTarget = 'pdf-remove';
  setStoredValue('pix_picker_target', pickerTarget);
  setNativePickerTarget(pickerTarget);
  setStoredValue('pix_active_section', 'sec-pdf');
  setStoredValue('pix_active_pdf_tool', 'pdf-remove');
  if(window.AndroidPicker && typeof window.AndroidPicker.clearSessionFiles === 'function') {
    window.AndroidPicker.clearSessionFiles();
  }
  if(window.AndroidPicker && typeof window.AndroidPicker.pickPdf === 'function') {
    window.AndroidPicker.pickPdf(); return;
  }
  document.getElementById('inp-pdf-remove').click();
}
function openPDFMerge(){
  pickerTarget = 'pdf-merge';
  setStoredValue('pix_picker_target', pickerTarget);
  setNativePickerTarget(pickerTarget);
  setStoredValue('pix_active_section', 'sec-pdf');
  setStoredValue('pix_active_pdf_tool', 'pdf-merge');
  if(window.AndroidPicker && typeof window.AndroidPicker.clearSessionFiles === 'function') {
    window.AndroidPicker.clearSessionFiles();
  }
  if(window.AndroidPicker && typeof window.AndroidPicker.pickPdfs === 'function') {
    window.AndroidPicker.pickPdfs(); return;
  }
  document.getElementById('inp-pdf-merge').click();
}

function clearPendingNativePayload() {
  if(window.AndroidPicker && typeof window.AndroidPicker.clearSessionFiles === 'function') {
    window.AndroidPicker.clearSessionFiles();
  }
}

function addNativeFilesFromAndroid(payload) {
  const items = JSON.parse(payload || '[]');
  if(!items.length) return;
  const nativeFiles = items.map(item => new File([dataURLtoBlob(item.dataUrl)], item.name, { type: item.mime || 'application/octet-stream' }));
  clearPendingNativePayload();
  const target = pickerTarget || getStoredValue('pix_picker_target', 'files');
  pickerTarget = 'files';
  setStoredValue('pix_picker_target', 'files');
  const pdfFiles = nativeFiles.filter(file => file.type === 'application/pdf' || /\.pdf$/i.test(file.name));
  if(target === 'pdf-convert' && pdfFiles[0]) {
    loadPdfForConvert(pdfFiles[0]);
    restoreStoredView();
    return;
  }
  if(target === 'pdf-remove' && pdfFiles[0]) {
    loadPdfPages(pdfFiles[0]);
    restoreStoredView();
    return;
  }
  if(target === 'pdf-merge' && pdfFiles.length) {
    loadMergeList(pdfFiles);
    restoreStoredView();
    return;
  }
  if(target === 'pdf-img-files') {
    addPdfQueueFiles(items
      .filter(item => (item.mime || '').startsWith('image/'))
      .map(item => buildPdfQueueEntry({
        name: item.name,
        type: item.mime || 'image/jpeg',
        dataUrl: item.dataUrl
      }))
      .filter(Boolean));
    restoreStoredView();
    return;
  }
  addFiles(nativeFiles);
  if(getStoredValue('pix_active_section', 'sec-convert') === 'sec-pdf') {
    restoreStoredView();
  }
}

function receivePendingNativeFiles() {
  if(!(window.AndroidPicker && typeof window.AndroidPicker.consumePendingFiles === 'function')) return;
  const payload = window.AndroidPicker.consumePendingFiles();
  if(payload) addNativeFilesFromAndroid(payload);
}

function addFiles(newFiles) {
  let addedCount = 0;
  Array.from(newFiles).forEach(f => {
    if(!files.find(x => x.name === f.name && x.size === f.size)) {
      files.push(f);
      addedCount += 1;
      if(isImageFile(f)) selected.add(files.length - 1);
    }
  });
  renderGrid();
  renderPdfImageQueue();
  updateCount();
  if(addedCount) toast(`${addedCount} file preview me add ho gayi`);
}

function addPdfQueueFiles(newFiles) {
  const status = document.getElementById('pdf-img-status');
  let addedCount = 0;
  Array.from(newFiles).forEach(entryLike => {
    const entry = entryLike?.file ? entryLike : buildPdfQueueEntry({
      name: entryLike.name,
      type: entryLike.type,
      size: entryLike.size,
      file: entryLike
    });
    if(!entry || !isImageFile(entry.file)) return;
    if(!pdfQueueFiles.find(item => item.name === entry.name && item.size === entry.size)) {
      pdfQueueFiles.push(entry);
      addedCount += 1;
    }
  });
  renderPdfImageQueue();
  if(status) {
    status.textContent = addedCount
      ? `${addedCount} new image preview me add hui`
      : `${pdfQueueFiles.length} image queue me already hain`;
  }
  persistPdfQueueFiles();
  showPdfImageImportPanel();
  if(addedCount) toast(`${addedCount} image preview me add ho gayi`);
}

function updateCount() {
  document.getElementById('file-count').textContent = files.length + ' file' + (files.length===1?'':'s');
}

function renderGrid() {
  const grid = document.getElementById('img-grid');
  const wrap = document.getElementById('grid-wrap');
  if(!files.length) { wrap.style.display = 'none'; return; }
  wrap.style.display = 'block';
  grid.innerHTML = '';
  files.forEach((f, i) => {
    const card = document.createElement('div');
    card.className = 'img-card' + (selected.has(i) ? ' sel' : '');
    if(f.type === 'application/pdf') {
      card.onclick = () => toggleSelByIndex(i);
      card.innerHTML = `<div class="img-pdf-icon">&#128196;</div><div class="img-check" onclick="event.stopPropagation();toggleSelByIndex(${i})">&#10003;</div><div class="img-remove" onclick="event.stopPropagation();removeFile(${i})">&#10005;</div><div class="img-name">${f.name}</div>`;
    } else {
      const url = URL.createObjectURL(f);
      card.onclick = () => openImageEditor(i);
      card.innerHTML = `<img src="${url}" alt=""><div class="img-check" onclick="event.stopPropagation();toggleSelByIndex(${i})">&#10003;</div><div class="img-remove" onclick="event.stopPropagation();removeFile(${i})">&#10005;</div><div class="img-edit">Edit</div><div class="img-name">${f.name}</div>`;
    }
    grid.appendChild(card);
  });
  updateSelInfo();
}

function toggleSel(i, card) {
  if(selected.has(i)) selected.delete(i); else selected.add(i);
  card.classList.toggle('sel');
  updateSelInfo();
}

function toggleSelByIndex(i) {
  if(selected.has(i)) selected.delete(i);
  else selected.add(i);
  renderGrid();
}

function updateSelInfo() {
  const imageCount = files.filter(isImageFile).length;
  document.getElementById('sel-info').textContent = selected.size + ' of ' + files.length + ' selected';
  document.getElementById('grid-preview-info').textContent = `${files.length} file preview me hain • ${imageCount} images ready for convert`;
}

function selectAll()   { files.forEach((_, i) => selected.add(i)); renderGrid(); }
function deselectAll() { selected.clear(); renderGrid(); }
function clearAll()    { files=[]; selected.clear(); converted=[]; document.getElementById('grid-wrap').style.display='none'; document.getElementById('output-list-wrap').style.display='none'; renderPdfImageQueue(); updateCount(); closeImageEditor(); if(window.AndroidPicker && typeof window.AndroidPicker.clearSessionFiles === 'function') window.AndroidPicker.clearSessionFiles(); }
function removeFile(i) { files.splice(i,1); selected.clear(); renderGrid(); renderPdfImageQueue(); updateCount(); if(editorState.index === i) closeImageEditor(); }

function pdfImages() {
  return pdfQueueFiles
    .map((entry, index) => ({ file: entry.file, index }))
    .filter(item => item.file.type && item.file.type.startsWith('image/'));
}

function renderPdfImageQueue() {
  const wrap = document.getElementById('pdf-img-queue-wrap');
  const grid = document.getElementById('pdf-img-queue');
  const info = document.getElementById('pdf-img-info');
  const status = document.getElementById('pdf-img-status');
  if(!wrap || !grid || !info) return;
  const items = pdfImages();
  if(!items.length) {
    wrap.style.display = 'none';
    grid.innerHTML = '';
    info.textContent = '0 images ready';
    if(status) status.textContent = 'Preview yahan show hogi';
    return;
  }
  wrap.style.display = 'block';
  info.textContent = `${items.length} image${items.length === 1 ? '' : 's'} ready for PDF`;
  if(status && !status.textContent.trim()) status.textContent = `${items.length} image queue me hain`;
  grid.innerHTML = '';
  items.forEach(({ file, index }) => {
    const cell = document.createElement('div');
    cell.className = 'pdf-img-card';
    const url = URL.createObjectURL(file);
    cell.innerHTML = `
      <img src="${url}" alt="${file.name}">
      <div class="pdf-img-remove" onclick="event.stopPropagation();removePdfQueueFile(${index})">&times;</div>
      <div class="pdf-img-name">${file.name}</div>
    `;
    grid.appendChild(cell);
  });
  if(getStoredValue('pix_active_section', 'sec-convert') === 'sec-pdf') {
    showPdfImageImportPanel();
    setTimeout(() => wrap.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 80);
  }
}

function clearPdfImages() {
  pdfQueueFiles = [];
  try { localStorage.removeItem('pix_pdf_queue'); } catch(e) {}
  removeNativeSessionValue(PDF_QUEUE_SESSION_KEY);
  if(window.AndroidPicker && typeof window.AndroidPicker.clearPdfImageQueue === 'function') {
    window.AndroidPicker.clearPdfImageQueue();
  }
  renderPdfImageQueue();
  if(window.AndroidPicker && typeof window.AndroidPicker.clearSessionFiles === 'function') {
    window.AndroidPicker.clearSessionFiles();
  }
}

function removePdfQueueFile(index) {
  pdfQueueFiles.splice(index, 1);
  persistPdfQueueFiles();
  renderPdfImageQueue();
}

// FORMAT
function setFmt(el, val, group='main') {
  const parent = el.parentElement;
  parent.querySelectorAll('.fmt-chip').forEach(c => c.classList.remove('active'));
  el.classList.add('active');
  if(group==='main') outputFmt = val;
  else if(group==='page-size') pageSizeFmt = val;
  else if(group==='pdf2img-fmt') pdf2imgFmt = val;
}

// CONVERT IMAGE
function getTargetSize(img) {
  const rw = parseInt(document.getElementById('rw').value)||0;
  const rh = parseInt(document.getElementById('rh').value)||0;
  const keepAR = document.getElementById('keep-ar').checked;
  if(!rw && !rh) return { w: img.width, h: img.height };
  if(rw && rh) return { w: rw, h: rh };
  if(rw && keepAR) return { w: rw, h: Math.round(img.height * rw / img.width) };
  if(rh && keepAR) return { w: Math.round(img.width * rh / img.height), h: rh };
  return { w: rw||img.width, h: rh||img.height };
}

function convertImage(file, fmt, quality) {
  return new Promise((resolve, reject) => {
    if(file.type === 'application/pdf') { resolve(null); return; }
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const {w, h} = getTargetSize(img);
      const canvas = document.createElement('canvas'); canvas.width=w; canvas.height=h;
      const ctx = canvas.getContext('2d');
      const opaqueOutput = ['jpeg', 'jpg', 'bmp', 'avif'].includes(fmt);
      if(opaqueOutput) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
      }
      ctx.drawImage(img,0,0,w,h);
      URL.revokeObjectURL(url);
      const mimeMap = { jpeg:'image/jpeg', jpg:'image/jpeg', png:'image/png', webp:'image/webp', avif:'image/avif', bmp:'image/bmp' };
      const mime = mimeMap[fmt] || 'image/jpeg';
      try {
        canvas.toBlob(blob => {
          if(!blob) { reject('Format not supported'); return; }
          resolve({ blob, name: file.name.replace(/\.[^.]+$/,'') + '.' + fmt, size: blob.size });
        }, mime, quality/100);
      } catch(e) { reject('Format not supported in this browser'); }
    };
    img.onerror = () => reject('Image load failed');
    img.src = url;
  });
}

async function startConvert() {
  const toConvert = selected.size ? [...selected].map(i=>files[i]) : files;
  if(!toConvert.length) { toast('Pehle files add karo!', '#ef4444'); return; }
  const quality = parseInt(document.getElementById('quality-sl').value);
  converted = [];

  if(outputFmt === 'pdf') { await convertImgToPdf(toConvert); return; }

  document.getElementById('prog-wrap').style.display = 'block';
  document.getElementById('output-list-wrap').style.display = 'none';

  for(let i=0; i<toConvert.length; i++) {
    const f = toConvert[i];
    const pct = Math.round((i/toConvert.length)*100);
    showProgress('prog', pct, `Converting ${i+1}/${toConvert.length}: ${f.name}`);
    try {
      const result = await convertImage(f, outputFmt, quality);
      if(result) { converted.push(result); addToGallery(result); }
    } catch(e) { toast(e, '#ef4444'); }
    await new Promise(r=>setTimeout(r,30));
  }

  showProgress('prog', 100, `Done! ${converted.length} files converted`);
  setTimeout(() => document.getElementById('prog-wrap').style.display='none', 1200);
  renderOutputList();
  toast(`${converted.length} files convert ho gaye!`);
}

function renderOutputList() {
  const list = document.getElementById('output-list');
  const wrap = document.getElementById('output-list-wrap');
  if(!converted.length) { wrap.style.display='none'; return; }
  wrap.style.display = 'block';
  list.innerHTML = '';
  converted.forEach((c, i) => {
    const url = URL.createObjectURL(c.blob);
    const isImg = !c.name.endsWith('.pdf');
    const item = document.createElement('div'); item.className = 'out-item';
    item.innerHTML = `
      ${isImg ? `<img class="out-thumb" src="${url}">` : `<div class="out-thumb" style="display:flex;align-items:center;justify-content:center;font-size:22px;">&#128196;</div>`}
      <div class="out-info"><div class="out-name">${c.name}</div><div class="out-size">${fmtSize(c.size)}</div></div>
      <button class="out-dl" onclick="downloadConverted(${i})" title="Download" type="button">&#11015;</button>
    `;
    list.appendChild(item);
  });
}

async function saveAllDownload() {
  if(!converted.length) { toast('Pehle convert karo!', '#ef4444'); return; }
  for(const c of converted) {
    triggerDownload(c.blob, c.name);
    await new Promise(r=>setTimeout(r,200));
  }
  toast('Sab files download ho gayi!');
}

async function downloadZip() {
  if(!converted.length) { toast('Pehle convert karo!', '#ef4444'); return; }
  toast('ZIP ban raha hai...', '#f59e0b');
  const zip = new JSZip();
  converted.forEach(c => zip.file(c.name, c.blob));
  const blob = await zip.generateAsync({ type:'blob', compression:'DEFLATE' });
  triggerDownload(blob, 'PixConvert_output.zip');
  toast('ZIP download ho gaya!');
}

// GALLERY
function addToGallery(item) {
  if(window.AndroidDownloader && typeof window.AndroidDownloader.listSavedFiles === 'function') {
    return;
  }
  const reader = new FileReader();
  reader.onload = e => {
    const entry = { name: item.name, size: item.size, dataURL: e.target.result, fmt: item.name.split('.').pop() };
    gallery.push(entry);
    try { localStorage.setItem('pixgallery', JSON.stringify(gallery.slice(-50))); } catch(e){}
    renderGallery();
  };
  reader.readAsDataURL(item.blob);
}

function loadSavedFiles() {
  if(window.AndroidDownloader && typeof window.AndroidDownloader.listSavedFiles === 'function') {
    try {
      gallery = JSON.parse(window.AndroidDownloader.listSavedFiles() || '[]');
    } catch(e) {
      gallery = [];
    }
    renderGallery();
    return;
  }
  renderGallery();
}

function savedFileIcon(file) {
  const mime = (file.mime || '').toLowerCase();
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if(mime.startsWith('image/')) return '&#128444;';
  if(ext === 'zip') return '&#128230;';
  if(ext === 'pdf') return '&#128196;';
  return '&#128193;';
}

function savedFileBadge(file) {
  const ext = (file.name.split('.').pop() || 'file').toLowerCase();
  return ext.toUpperCase();
}

function renderPdf2ImgPreview() {
  const wrap = document.getElementById('pdf2img-preview-wrap');
  const preview = document.getElementById('pdf2img-preview');
  if(!wrap || !preview) return;
  if(!pdf2imgSource) {
    wrap.style.display = 'none';
    preview.innerHTML = '';
    return;
  }
  wrap.style.display = 'block';
  preview.innerHTML = `
    <div class="out-item">
      <div class="saved-thumb">&#128196;</div>
      <div class="out-info">
        <div class="out-name">${pdf2imgSource.name}</div>
        <div class="out-size">${fmtSize(pdf2imgSource.size)} &bull; ${pdf2imgSource.pages} pages</div>
      </div>
    </div>
  `;
}

function renderGallery() {
  const grid = document.getElementById('gallery-grid');
  const empty = document.getElementById('gallery-empty');
  if(!gallery.length) { empty.style.display='block'; grid.innerHTML=''; return; }
  empty.style.display = 'none';
  grid.innerHTML = '';
  gallery.forEach((g, i) => {
    const cell = document.createElement('div'); cell.className = 'out-item';
    const thumb = g.thumb
      ? `<img class="saved-thumb" src="${g.thumb}" alt="${g.name}">`
      : `<div class="saved-thumb">${savedFileIcon(g)}</div>`;
    cell.innerHTML = `
      ${thumb}
      <div class="out-info">
        <div class="out-name">${g.name}</div>
        <div class="out-size">${fmtSize(g.size || 0)} &bull; ${savedFileBadge(g)}</div>
      </div>
      <div class="saved-actions">
        <button class="saved-action" type="button" title="Open" onclick="openSavedFile(${i}, event)">&#128065;</button>
        <button class="saved-action share" type="button" title="Share" onclick="shareSavedFile(${i}, event)">&#10150;</button>
        <button class="saved-action rename" type="button" title="Rename" onclick="renameSavedFile(${i}, event)">&#9998;</button>
        <button class="saved-action delete" type="button" title="Delete" onclick="deleteSavedFile(${i}, event)">&#128465;</button>
      </div>
    `;
    grid.appendChild(cell);
  });
}

function openSavedFile(index, event) {
  if(event) event.stopPropagation();
  const file = gallery[index];
  if(!file) return;
  if(window.AndroidDownloader && file.uri) {
    window.AndroidDownloader.openSavedFile(file.uri, file.mime || '');
    return;
  }
  if(file.dataURL) triggerDownload(dataURLtoBlob(file.dataURL), file.name);
}

function shareSavedFile(index, event) {
  if(event) event.stopPropagation();
  const file = gallery[index];
  if(!file) return;
  if(window.AndroidDownloader && file.uri) {
    window.AndroidDownloader.shareSavedFile(file.uri, file.mime || '');
    return;
  }
  toast('Share yahan available nahi hai', '#f59e0b');
}

function renameSavedFile(index, event) {
  if(event) event.stopPropagation();
  const file = gallery[index];
  if(!file || !(window.AndroidDownloader && file.uri && typeof window.AndroidDownloader.renameSavedFile === 'function')) {
    toast('Rename yahan available nahi hai', '#f59e0b');
    return;
  }
  const baseName = file.name.replace(/\.[^.]+$/, '');
  const nextName = window.prompt('Naya file name likho', baseName);
  if(nextName === null) return;
  const result = window.AndroidDownloader.renameSavedFile(file.uri, nextName);
  if(result) {
    loadSavedFiles();
    toast('File rename ho gayi!');
  } else {
    toast('Rename failed', '#ef4444');
  }
}

function deleteSavedFile(index, event) {
  if(event) event.stopPropagation();
  const file = gallery[index];
  if(!file || !(window.AndroidDownloader && file.uri && typeof window.AndroidDownloader.deleteSavedFile === 'function')) {
    toast('Delete yahan available nahi hai', '#f59e0b');
    return;
  }
  if(!window.confirm(`Delete "${file.name}"?`)) return;
  const result = window.AndroidDownloader.deleteSavedFile(file.uri);
  if(result) {
    loadSavedFiles();
    toast('File delete ho gayi!');
  } else {
    toast('Delete failed', '#ef4444');
  }
}

// IMAGE TO PDF
async function convertImgToPdf(filesToUse) {
  const toUse = filesToUse || pdfImages().map(item => item.file);
  if(!toUse.length) { toast('Images add karo pehle!', '#ef4444'); return; }

  toast('PDF ban raha hai...', '#f59e0b');
  document.getElementById('prog-wrap').style.display='block';

  const { jsPDF } = window.jspdf;
  const sizeMap = { a4:[210,297], letter:[215.9,279.4], a3:[297,420] };
  const [pw,ph] = sizeMap[pageSizeFmt]||sizeMap.a4;
  const doc = new jsPDF({ orientation:'portrait', unit:'mm', format:pageSizeFmt });
  let first = true;

  for(let i=0; i<toUse.length; i++) {
    const f = toUse[i];
    if(f.type==='application/pdf') continue;
    showProgress('prog', Math.round(i/toUse.length*100), `Adding page ${i+1}/${toUse.length}`);
    const dataURL = await new Promise(res=>{
      const img=new Image(), url=URL.createObjectURL(f);
      img.onload=()=>{ const c=document.createElement('canvas');c.width=img.width;c.height=img.height;const cctx=c.getContext('2d');cctx.fillStyle='#ffffff';cctx.fillRect(0,0,c.width,c.height);cctx.drawImage(img,0,0);res(c.toDataURL('image/jpeg',0.9));URL.revokeObjectURL(url);};
      img.src=url;
    });
    if(!first) doc.addPage();
    first=false;
    doc.addImage(dataURL,'JPEG',0,0,pw,ph,'','FAST');
    await new Promise(r=>setTimeout(r,30));
  }

  showProgress('prog',100,'PDF ready!');
  setTimeout(()=>document.getElementById('prog-wrap').style.display='none',1000);

  const blob = doc.output('blob');
  const result = { blob, name:'PixConvert_output.pdf', size:blob.size };
  converted.push(result);
  triggerDownload(blob,'PixConvert_output.pdf');
  renderOutputList();
  toast('PDF download ho gaya!');
}

// PDF TO IMAGE
async function loadPdfForConvert(file) {
  if(!file) return;
  toast('PDF load ho raha hai...','#f59e0b');
  const ab = await file.arrayBuffer();
  pdfDoc = await pdfjsLib.getDocument({ data: ab }).promise;
  converted = [];
  pdf2imgResults = [];
  pdf2imgZipBlob = null;
  pdf2imgSource = { name: file.name, size: file.size || 0, pages: pdfDoc.numPages };
  document.getElementById('pdf2img-out').innerHTML = '';
  document.getElementById('output-list-wrap').style.display = 'none';
  renderPdf2ImgPreview();
  toast(`PDF load hua - ${pdfDoc.numPages} pages`, '#22d3a5');
}

async function convertPdfToImg() {
  if(!pdfDoc) { toast('Pehle PDF upload karo!','#ef4444'); return; }
  const scale = parseFloat(document.getElementById('pdf-scale').value);
  const fmt = pdf2imgFmt;
  const mimeMap = { jpeg:'image/jpeg', png:'image/png', webp:'image/webp' };
  const mime = mimeMap[fmt]||'image/jpeg';
  const out = document.getElementById('pdf2img-out');
  const zip = new JSZip();
  pdf2imgResults = [];
  pdf2imgZipBlob = null;
  converted = [];

  document.getElementById('pdf-prog-wrap').style.display='block';
  out.innerHTML = '';

  for(let p=1; p<=pdfDoc.numPages; p++) {
    showProgress('pdf-prog', Math.round(p/pdfDoc.numPages*100), `Page ${p}/${pdfDoc.numPages} convert ho raha hai`);
    const page = await pdfDoc.getPage(p);
    const vp = page.getViewport({scale});
    const canvas=document.createElement('canvas'); canvas.width=vp.width; canvas.height=vp.height;
    await page.render({canvasContext:canvas.getContext('2d'),viewport:vp}).promise;
    const blob = await new Promise(res=>canvas.toBlob(res,mime,0.9));
    const fname = `page_${String(p).padStart(3,'0')}.${fmt}`;
    zip.file(fname, blob);
    const url=URL.createObjectURL(blob);
    const entry = { blob, name: fname, size: blob.size };
    converted.push(entry);
    pdf2imgResults.push(entry);
    addToGallery(entry);
    await new Promise(r=>setTimeout(r,20));
  }

  showProgress('pdf-prog',100,`${pdfDoc.numPages} pages convert ho gaye!`);
  setTimeout(()=>document.getElementById('pdf-prog-wrap').style.display='none',1000);
  pdf2imgZipBlob = await zip.generateAsync({type:'blob',compression:'DEFLATE'});
  renderOutputList();
  toast('Images convert ho gayi. Ab ZIP download ya gallery save kar sakte ho!');
}

function downloadPdfImagesZip() {
  if(!pdf2imgZipBlob) {
    toast('Pehle PDF ko images me convert karo!', '#ef4444');
    return;
  }
  triggerDownload(pdf2imgZipBlob,'pdf_pages.zip');
  toast('ZIP download ho gaya!');
}

async function savePdfImagesToGallery() {
  if(!pdf2imgResults.length) {
    toast('Pehle PDF ko images me convert karo!', '#ef4444');
    return;
  }
  if(!(window.AndroidDownloader && typeof window.AndroidDownloader.saveImageToGallery === 'function')) {
    for (const item of pdf2imgResults) {
      triggerDownload(item.blob, item.name);
      await new Promise(r=>setTimeout(r,200));
    }
    toast('Images download ho gayi!');
    return;
  }
  for (const item of pdf2imgResults) {
    await new Promise(resolve => {
      const reader = new FileReader();
      reader.onloadend = () => {
        window.AndroidDownloader.saveImageToGallery(reader.result, item.name, item.blob.type || 'image/jpeg');
        setTimeout(resolve, 180);
      };
      reader.readAsDataURL(item.blob);
    });
  }
  toast('PDF images gallery me save ho gayi!');
}

// PDF REMOVE PAGES
async function loadPdfPages(file) {
  if(!file) return;
  removedPages.clear();
  const ab = await file.arrayBuffer();
  pdfDoc = await pdfjsLib.getDocument({data:ab}).promise;
  const container = document.getElementById('pdf-pages');
  const wrap = document.getElementById('pages-wrap');
  container.innerHTML=''; wrap.style.display='block';
  for(let i=1;i<=pdfDoc.numPages;i++){
    const div=document.createElement('div'); div.className='pdf-page-card'; div.dataset.page=i;
    div.innerHTML=`<div class="pp-num">${i}</div><div class="pp-label">Page ${i}</div><div class="pp-del" onclick="event.stopPropagation();toggleRemovePage(${i},this.parentElement)">&#10005;</div>`;
    div.onclick=()=>toggleRemovePage(i,div);
    container.appendChild(div);
  }
  toast(`${pdfDoc.numPages} pages load ho gaye`,'#22d3a5');
}

function toggleRemovePage(i,el){
  if(removedPages.has(i)){removedPages.delete(i);el.classList.remove('removed');el.classList.remove('selected');}
  else{removedPages.add(i);el.classList.add('removed');el.classList.add('selected');}
}

async function savePDFWithRemovals(){
  if(!pdfDoc){toast('PDF load karo pehle!','#ef4444');return;}
  if(!removedPages.size){toast('Koi page remove nahi kiya!','#f59e0b');return;}
  toast('PDF save ho raha hai...','#f59e0b');
  const {jsPDF}=window.jspdf;
  const doc=new jsPDF({orientation:'portrait',unit:'mm',format:'a4'});
  let first=true;
  for(let p=1;p<=pdfDoc.numPages;p++){
    if(removedPages.has(p)) continue;
    const page=await pdfDoc.getPage(p);
    const vp=page.getViewport({scale:2});
    const canvas=document.createElement('canvas');canvas.width=vp.width;canvas.height=vp.height;
    await page.render({canvasContext:canvas.getContext('2d'),viewport:vp}).promise;
    const dataURL=canvas.toDataURL('image/jpeg',0.9);
    if(!first) doc.addPage(); first=false;
    doc.addImage(dataURL,'JPEG',0,0,210,297,'','FAST');
    await new Promise(r=>setTimeout(r,20));
  }
  const blob=doc.output('blob');
  triggerDownload(blob,'pdf_edited.pdf');
  toast(`PDF save ho gaya (${pdfDoc.numPages-removedPages.size} pages)`);
}

// PDF MERGE
function loadMergeList(fileList){
  mergeFiles=Array.from(fileList);
  const list=document.getElementById('merge-list');
  const wrap=document.getElementById('merge-wrap');
  list.innerHTML=''; wrap.style.display='block';
  mergeFiles.forEach((f,i)=>{
    const d=document.createElement('div'); d.className='merge-item';
    d.innerHTML=`<span class="mi-drag">&#8942;&#8942;</span><span class="mi-name">${f.name}</span><span class="mi-x" onclick="removeMergeItem(${i})">&#10005;</span>`;
    list.appendChild(d);
  });
  toast(`${mergeFiles.length} PDFs ready for merge`,'#22d3a5');
}

function removeMergeItem(i){ mergeFiles.splice(i,1); loadMergeList(mergeFiles); }

async function mergePDFs(){
  if(mergeFiles.length<2){toast('Kam se kam 2 PDFs chahiye!','#ef4444');return;}
  toast('PDFs merge ho rahe hain...','#f59e0b');
  const {jsPDF}=window.jspdf;
  const doc=new jsPDF({orientation:'portrait',unit:'mm',format:'a4'});
  let first=true;
  for(const file of mergeFiles){
    const ab=await file.arrayBuffer();
    const pdf=await pdfjsLib.getDocument({data:ab}).promise;
    for(let p=1;p<=pdf.numPages;p++){
      const page=await pdf.getPage(p);
      const vp=page.getViewport({scale:2});
      const canvas=document.createElement('canvas');canvas.width=vp.width;canvas.height=vp.height;
      await page.render({canvasContext:canvas.getContext('2d'),viewport:vp}).promise;
      const dataURL=canvas.toDataURL('image/jpeg',0.9);
      if(!first) doc.addPage(); first=false;
      doc.addImage(dataURL,'JPEG',0,0,210,297,'','FAST');
      await new Promise(r=>setTimeout(r,20));
    }
  }
  const blob=doc.output('blob');
  triggerDownload(blob,'merged_output.pdf');
  toast('Merged PDF download ho gaya!');
}

// DRAG DROP
const dz=document.getElementById('drop-zone');
dz.addEventListener('dragover',e=>{e.preventDefault();dz.classList.add('drag');});
dz.addEventListener('dragleave',()=>dz.classList.remove('drag'));
dz.addEventListener('drop',e=>{e.preventDefault();dz.classList.remove('drag');addFiles(e.dataTransfer.files);});
attachEditorCanvasEvents();
document.getElementById('editor-modal').addEventListener('click', event => {
  if(event.target.id === 'editor-modal') closeImageEditor();
});

// INIT
if(window.AndroidPicker && typeof window.AndroidPicker.notifyReady === 'function') {
  window.AndroidPicker.notifyReady();
}
pickerTarget = getStoredValue('pix_picker_target', 'files');
setNativePickerTarget(pickerTarget);
restorePdfQueueFiles();
restoreStoredView();
receivePendingNativeFiles();
loadSavedFiles();
renderPdfImageQueue();
