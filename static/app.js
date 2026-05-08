const tabs = Array.from(document.querySelectorAll("[data-tool-target]"));
const panels = Array.from(document.querySelectorAll("[data-tool-panel]"));
const forms = Array.from(document.querySelectorAll("[data-download-form]"));
const viewerForms = Array.from(document.querySelectorAll("[data-viewer-form]"));
const viewerUrls = new WeakMap();

function activatePanel(target) {
  tabs.forEach((tab) => {
    const isActive = tab.dataset.toolTarget === target;
    tab.classList.toggle("is-active", isActive);
    tab.setAttribute("aria-selected", String(isActive));
  });

  panels.forEach((panel) => {
    panel.classList.toggle("is-active", panel.dataset.toolPanel === target);
  });
}

function readDownloadName(response) {
  const disposition = response.headers.get("Content-Disposition") || "";
  const utfMatch = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utfMatch?.[1]) {
    return decodeURIComponent(utfMatch[1]);
  }

  const plainMatch = disposition.match(/filename="?([^"]+)"?/i);
  if (plainMatch?.[1]) {
    return plainMatch[1];
  }

  return "download";
}

async function submitAndDownload(form) {
  const status = form.querySelector(".tool-status");
  const button = form.querySelector("button[type='submit']");
  const submitLabel = button.textContent;

  status.textContent = "Processing...";
  status.classList.remove("is-error", "is-success");
  button.disabled = true;
  button.textContent = "Working...";

  try {
    const response = await fetch(form.action, {
      method: "POST",
      body: new FormData(form),
    });

    if (!response.ok) {
      throw new Error(await response.text());
    }

    const blob = await response.blob();
    const downloadName = readDownloadName(response);
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = blobUrl;
    link.download = downloadName;
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(blobUrl);

    status.textContent = `Downloaded ${downloadName}.`;
    status.classList.add("is-success");
  } catch (error) {
    status.textContent = error.message || "Something went wrong while processing the file.";
    status.classList.add("is-error");
  } finally {
    button.disabled = false;
    button.textContent = submitLabel;
  }
}

function clearViewerObjectUrl(form) {
  const activeUrl = viewerUrls.get(form);
  if (activeUrl) {
    URL.revokeObjectURL(activeUrl);
    viewerUrls.delete(form);
  }
}

function viewerLabel(kind) {
  return kind === "docx" ? "DOCX" : "PDF";
}

function viewerPlaceholder(kind) {
  return kind === "docx"
    ? "Upload a DOCX file to preview its text and tables here."
    : "Upload a PDF file to preview it here with the browser's built-in PDF reader.";
}

function resetViewer(form, message = viewerPlaceholder(form.dataset.viewerKind || "pdf")) {
  clearViewerObjectUrl(form);

  const meta = form.parentElement.querySelector("[data-viewer-meta]");
  const link = form.parentElement.querySelector("[data-viewer-link]");
  const canvas = form.parentElement.querySelector("[data-viewer-canvas]");

  meta.textContent = "No document loaded.";
  link.hidden = true;
  link.removeAttribute("href");
  canvas.classList.add("is-empty");
  canvas.innerHTML = `<p class="viewer-placeholder">${message}</p>`;
}

function showViewerStatus(form, message, isError = false) {
  const status = form.querySelector(".tool-status");
  status.textContent = message;
  status.classList.toggle("is-error", isError);
  status.classList.toggle("is-success", !isError && Boolean(message));
}

function isPdfFile(file) {
  return file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
}

function isDocxFile(file) {
  return (
    file.type ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    file.name.toLowerCase().endsWith(".docx")
  );
}

function renderPdfPreview(form, file) {
  clearViewerObjectUrl(form);

  const meta = form.parentElement.querySelector("[data-viewer-meta]");
  const link = form.parentElement.querySelector("[data-viewer-link]");
  const canvas = form.parentElement.querySelector("[data-viewer-canvas]");
  const blobUrl = URL.createObjectURL(file);

  viewerUrls.set(form, blobUrl);
  meta.textContent = `Previewing ${file.name}`;
  link.href = blobUrl;
  link.hidden = false;
  canvas.classList.remove("is-empty");
  canvas.innerHTML = "";

  const frame = document.createElement("iframe");
  frame.className = "viewer-frame";
  frame.src = blobUrl;
  frame.title = `Preview of ${file.name}`;
  canvas.append(frame);
}

async function renderDocxPreview(form, file) {
  const meta = form.parentElement.querySelector("[data-viewer-meta]");
  const link = form.parentElement.querySelector("[data-viewer-link]");
  const canvas = form.parentElement.querySelector("[data-viewer-canvas]");
  const payload = new FormData();

  payload.append("document_file", file);

  const response = await fetch("/viewer/docx", {
    method: "POST",
    body: payload,
  });

  if (!response.ok) {
    throw new Error(await response.text());
  }

  const { filename, html } = await response.json();
  clearViewerObjectUrl(form);

  meta.textContent = `Previewing ${filename}`;
  link.hidden = true;
  link.removeAttribute("href");
  canvas.classList.remove("is-empty");
  canvas.innerHTML = `<article class="docx-preview">${html}</article>`;
}

async function previewDocument(form) {
  const input = form.querySelector("input[type='file']");
  const button = form.querySelector("button[type='submit']");
  const submitLabel = button.textContent;
  const file = input.files?.[0];
  const kind = form.dataset.viewerKind || "pdf";

  if (!file) {
    showViewerStatus(form, `Choose a ${viewerLabel(kind)} file first.`, true);
    resetViewer(form);
    return;
  }

  showViewerStatus(form, "Preparing preview...");
  button.disabled = true;
  button.textContent = "Loading...";

  try {
    if (kind === "pdf") {
      if (!isPdfFile(file)) {
        throw new Error("Only PDF files are supported in the PDF viewer.");
      }
      renderPdfPreview(form, file);
    } else if (kind === "docx") {
      if (!isDocxFile(file)) {
        throw new Error("Only DOCX files are supported in the DOCX viewer.");
      }
      await renderDocxPreview(form, file);
    } else {
      throw new Error("Unsupported viewer type.");
    }

    showViewerStatus(form, `Preview ready for ${file.name}.`);
  } catch (error) {
    resetViewer(form);
    showViewerStatus(
      form,
      error.message || "Something went wrong while building the preview.",
      true,
    );
  } finally {
    button.disabled = false;
    button.textContent = submitLabel;
  }
}

tabs.forEach((tab) => {
  tab.addEventListener("click", () => activatePanel(tab.dataset.toolTarget));
});

forms.forEach((form) => {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    await submitAndDownload(form);
  });
});

viewerForms.forEach((form) => {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    await previewDocument(form);
  });

  form.querySelector("input[type='file']")?.addEventListener("change", () => {
    const status = form.querySelector(".tool-status");
    status.textContent = "";
    status.classList.remove("is-error", "is-success");
  });

  resetViewer(form);
});

if (tabs[0]) {
  activatePanel(tabs[0].dataset.toolTarget);
}
