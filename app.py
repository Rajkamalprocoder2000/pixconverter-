from io import BytesIO
from html import escape
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

from flask import Flask, Response, jsonify, render_template, request
from PIL import Image
from pypdf import PdfReader, PdfWriter
import fitz
from docx import Document as WordDocument
from docx.document import Document as DocxDocument
from docx.oxml.table import CT_Tbl
from docx.oxml.text.paragraph import CT_P
from docx.table import Table
from docx.text.paragraph import Paragraph


app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 50 * 1024 * 1024  # 50 MB


def _supported_formats() -> list[str]:
    Image.init()
    formats = sorted({f.upper() for f in Image.SAVE.keys() if f})
    return formats


def _normalize_image_mode_for_target(img: Image.Image, target_format: str) -> Image.Image:
    target_format = target_format.upper()
    if target_format in {"JPEG", "JPG"} and img.mode in {"RGBA", "LA", "P"}:
        background = Image.new("RGB", img.size, (255, 255, 255))
        if img.mode == "P":
            img = img.convert("RGBA")
        background.paste(img, mask=img.split()[-1] if img.mode in {"RGBA", "LA"} else None)
        return background
    if target_format in {"BMP", "PPM"} and img.mode not in {"RGB", "L"}:
        return img.convert("RGB")
    return img


def _open_uploaded_image(file_storage) -> Image.Image:
    raw = file_storage.read()
    img = Image.open(BytesIO(raw))
    img.load()
    return img


def _pdf_safe_image(img: Image.Image) -> Image.Image:
    if img.mode == "RGBA":
        background = Image.new("RGB", img.size, (255, 255, 255))
        background.paste(img, mask=img.split()[-1])
        return background
    if img.mode in {"LA", "P"}:
        return _pdf_safe_image(img.convert("RGBA"))
    if img.mode != "RGB":
        return img.convert("RGB")
    return img


def _download_response(content: bytes, *, mimetype: str, download_name: str) -> Response:
    return Response(
        content,
        mimetype=mimetype,
        headers={"Content-Disposition": f'attachment; filename="{download_name}"'},
    )


def _selected_files(field_name: str):
    return [file for file in request.files.getlist(field_name) if file and file.filename]


def _image_mimetype(extension: str) -> str:
    return {
        "jpg": "image/jpeg",
        "jpeg": "image/jpeg",
        "png": "image/png",
        "webp": "image/webp",
        "gif": "image/gif",
        "bmp": "image/bmp",
        "tiff": "image/tiff",
    }.get(extension, f"image/{extension}")


def _parse_page_spec(page_spec: str, total_pages: int) -> list[int]:
    if not page_spec:
        raise ValueError("Please enter pages to extract, for example 1,3-5.")

    page_numbers: list[int] = []
    seen: set[int] = set()

    for chunk in (part.strip() for part in page_spec.split(",")):
        if not chunk:
            continue

        if "-" in chunk:
            start_text, end_text = (part.strip() for part in chunk.split("-", 1))
            if not start_text.isdigit() or not end_text.isdigit():
                raise ValueError("Page ranges must look like 2-4.")
            start_page = int(start_text)
            end_page = int(end_text)
            if start_page > end_page:
                raise ValueError("Page ranges must go from smaller to larger numbers.")
            numbers = range(start_page, end_page + 1)
        else:
            if not chunk.isdigit():
                raise ValueError("Use comma-separated page numbers like 1,3,5.")
            numbers = [int(chunk)]

        for page_number in numbers:
            if not 1 <= page_number <= total_pages:
                raise ValueError(f"Page {page_number} is outside this PDF's {total_pages} pages.")
            if page_number not in seen:
                seen.add(page_number)
                page_numbers.append(page_number - 1)

    if not page_numbers:
        raise ValueError("Please choose at least one page.")

    return page_numbers


def _iter_docx_blocks(document: DocxDocument):
    for child in document.element.body.iterchildren():
        if isinstance(child, CT_P):
            yield Paragraph(child, document)
        elif isinstance(child, CT_Tbl):
            yield Table(child, document)


def _render_docx_runs(paragraph: Paragraph) -> str:
    parts: list[str] = []

    for run in paragraph.runs:
        text = escape(run.text).replace("\n", "<br>")
        if not text:
            continue
        if run.bold:
            text = f"<strong>{text}</strong>"
        if run.italic:
            text = f"<em>{text}</em>"
        if run.underline:
            text = f'<span class="docx-underline">{text}</span>'
        parts.append(text)

    if parts:
        return "".join(parts)

    return escape(paragraph.text).replace("\n", "<br>")


def _render_docx_paragraph(paragraph: Paragraph) -> str:
    text_content = paragraph.text.strip()
    if not text_content:
        return ""

    style_name = (paragraph.style.name if paragraph.style else "").strip()
    rendered = _render_docx_runs(paragraph)

    if style_name == "Title":
        return f"<h1>{rendered}</h1>"
    if style_name == "Subtitle":
        return f'<p class="docx-subtitle">{rendered}</p>'
    if style_name.startswith("Heading"):
        level_text = "".join(ch for ch in style_name if ch.isdigit())
        level = min(max(int(level_text or "2"), 1), 6)
        return f"<h{level}>{rendered}</h{level}>"

    return f"<p>{rendered}</p>"


def _render_docx_table(table: Table) -> str:
    rows: list[str] = []

    for row in table.rows:
        cells: list[str] = []
        for cell in row.cells:
            cell_parts = []
            for paragraph in cell.paragraphs:
                rendered = _render_docx_paragraph(paragraph)
                if rendered:
                    cell_parts.append(rendered)
            cells.append(f"<td>{''.join(cell_parts) or '&nbsp;'}</td>")
        rows.append(f"<tr>{''.join(cells)}</tr>")

    return (
        '<div class="docx-table-wrap"><table class="docx-table">'
        f"{''.join(rows)}</table></div>"
    )


def _render_docx_preview(file_storage) -> str:
    document = WordDocument(BytesIO(file_storage.read()))
    blocks: list[str] = []

    for block in _iter_docx_blocks(document):
        if isinstance(block, Paragraph):
            rendered = _render_docx_paragraph(block)
        else:
            rendered = _render_docx_table(block)
        if rendered:
            blocks.append(rendered)

    if not blocks:
        return "<p>This DOCX file does not contain previewable text.</p>"

    return "".join(blocks)


@app.get("/")
def index() -> str:
    return render_template("index.html", formats=_supported_formats())


@app.post("/convert")
def convert() -> Response:
    file = request.files.get("image")
    target_format = (request.form.get("target_format") or "").strip().upper()

    if not file or file.filename == "":
        return Response("Please upload an image file.", status=400)
    if not target_format:
        return Response("Please choose a target format.", status=400)
    if target_format not in _supported_formats():
        return Response(f"Unsupported target format: {target_format}", status=400)

    try:
        img = _open_uploaded_image(file)
    except Exception:
        return Response("Invalid or unsupported input image.", status=400)

    converted = _normalize_image_mode_for_target(img, target_format)
    output = BytesIO()
    save_format = "JPEG" if target_format == "JPG" else target_format
    converted.save(output, format=save_format)
    output.seek(0)

    original_name = Path(file.filename).stem or "converted-image"
    extension = "jpg" if target_format in {"JPEG", "JPG"} else target_format.lower()
    download_name = f"{original_name}.{extension}"

    return _download_response(
        output.getvalue(),
        mimetype=_image_mimetype(extension),
        download_name=download_name,
    )


@app.post("/pdf/image-to-pdf")
def image_to_pdf() -> Response:
    image_files = _selected_files("images")
    if not image_files:
        return Response("Please upload one or more image files.", status=400)

    images: list[Image.Image] = []
    for file in image_files:
        try:
            images.append(_pdf_safe_image(_open_uploaded_image(file)))
        except Exception:
            return Response(f"Invalid image file: {file.filename}", status=400)

    output = BytesIO()
    first_image, *remaining_images = images
    first_image.save(output, format="PDF", save_all=True, append_images=remaining_images)
    output.seek(0)

    base_name = Path(image_files[0].filename).stem or "images"
    return _download_response(
        output.getvalue(),
        mimetype="application/pdf",
        download_name=f"{base_name}-bundle.pdf",
    )


@app.post("/pdf/to-images")
def pdf_to_images() -> Response:
    pdf_file = request.files.get("pdf_file")
    page_spec = (request.form.get("page_spec") or "").strip()
    if not pdf_file or not pdf_file.filename:
        return Response("Please upload a PDF file.", status=400)

    try:
        pdf = fitz.open(stream=pdf_file.read(), filetype="pdf")
    except Exception:
        return Response("Invalid PDF file.", status=400)

    archive = BytesIO()
    pdf_name = Path(pdf_file.filename).stem or "document"

    with pdf, ZipFile(archive, "w", compression=ZIP_DEFLATED) as zip_file:
        try:
            page_indices = (
                _parse_page_spec(page_spec, pdf.page_count)
                if page_spec
                else list(range(pdf.page_count))
            )
        except ValueError as exc:
            return Response(str(exc), status=400)

        for index in page_indices:
            page = pdf[index]
            page_index = index + 1
            pix = page.get_pixmap(matrix=fitz.Matrix(2, 2), alpha=False)
            zip_file.writestr(f"{pdf_name}-page-{page_index}.png", pix.tobytes("png"))

    return _download_response(
        archive.getvalue(),
        mimetype="application/zip",
        download_name=f"{pdf_name}-pages.zip",
    )


@app.post("/pdf/merge")
def merge_pdfs() -> Response:
    pdf_files = _selected_files("pdf_files")
    if len(pdf_files) < 2:
        return Response("Please upload at least two PDF files to merge.", status=400)

    writer = PdfWriter()
    for file in pdf_files:
        try:
            reader = PdfReader(BytesIO(file.read()))
        except Exception:
            return Response(f"Invalid PDF file: {file.filename}", status=400)
        for page in reader.pages:
            writer.add_page(page)

    output = BytesIO()
    writer.write(output)
    output.seek(0)

    return _download_response(
        output.getvalue(),
        mimetype="application/pdf",
        download_name="merged-documents.pdf",
    )


@app.post("/pdf/extract")
def extract_pdf_pages() -> Response:
    pdf_file = request.files.get("source_pdf")
    page_spec = (request.form.get("page_spec") or "").strip()

    if not pdf_file or not pdf_file.filename:
        return Response("Please upload a PDF file.", status=400)

    try:
        reader = PdfReader(BytesIO(pdf_file.read()))
    except Exception:
        return Response("Invalid PDF file.", status=400)

    try:
        page_indices = _parse_page_spec(page_spec, len(reader.pages))
    except ValueError as exc:
        return Response(str(exc), status=400)

    writer = PdfWriter()
    for index in page_indices:
        writer.add_page(reader.pages[index])

    output = BytesIO()
    writer.write(output)
    output.seek(0)

    source_name = Path(pdf_file.filename).stem or "document"
    return _download_response(
        output.getvalue(),
        mimetype="application/pdf",
        download_name=f"{source_name}-extract.pdf",
    )


@app.post("/viewer/docx")
def preview_docx() -> Response:
    document_file = request.files.get("document_file")
    if not document_file or not document_file.filename:
        return Response("Please upload a DOCX file.", status=400)

    if Path(document_file.filename).suffix.lower() != ".docx":
        return Response("Word preview currently supports DOCX files only.", status=400)

    try:
        preview_html = _render_docx_preview(document_file)
    except Exception:
        return Response("Invalid DOCX file.", status=400)

    return jsonify({"filename": document_file.filename, "html": preview_html})


@app.errorhandler(413)
def request_entity_too_large(_error) -> Response:
    return Response("Uploaded files are too large. Keep the total upload under 50 MB.", status=413)


if __name__ == "__main__":
    app.run(debug=True, host="127.0.0.1", port=5000)
