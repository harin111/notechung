import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const config = window.DUO_NOTES_CONFIG ?? {};
const configured = /^https:\/\/.+\.supabase\.co$/.test(config.supabaseUrl ?? '')
  && (config.supabaseAnonKey ?? '').length > 20
  && !config.supabaseAnonKey.includes('YOUR_');
const client = configured ? createClient(config.supabaseUrl, config.supabaseAnonKey) : null;
const IMAGE_BUCKET = 'note-images';
const MAX_IMAGE_SIZE = 8 * 1024 * 1024;
const IMAGE_EXTENSIONS = {
  'image/avif': 'avif',
  'image/gif': 'gif',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp'
};

const elements = Object.fromEntries([
  'connection-label', 'notes-view', 'note-count', 'new-note-button', 'empty-create-button', 'search-input',
  'notes-list', 'editor-breadcrumb', 'save-state', 'delete-note-button', 'empty-state', 'note-editor',
  'editor-date', 'title-input', 'body-input', 'conflict-message', 'load-latest-button', 'keep-mine-button',
  'pin-note-button', 'history-dialog', 'history-note-title', 'history-status', 'history-list',
  'close-history-button', 'note-paper', 'image-input', 'add-image-button', 'pin-images-button', 'image-gallery', 'image-error', 'image-status',
  'font-family-input', 'font-size-input', 'text-color-input', 'pen-mode-button', 'pen-color-input',
  'highlight-mode-button', 'undo-stroke-button', 'redo-stroke-button', 'ink-canvas'
].map((id) => [id, document.getElementById(id)]));

let notes = [];
let noteImages = [];
let noteStrokes = [];
let activeNote = null;
let saveTimer;
let isDirty = false;
let realtimeChannel;
let editRevision = 0;
let imageDrag;
let activeStroke;
let editorRange;
let drawingTool = null;
let noteEditSessions = new Map();
let editSessionId = createEditSessionId();
let editSessionFinalized = false;
const allowedFonts = new Set(['Arial', 'Georgia', 'Verdana', 'Tahoma', 'Courier New']);

function setConnection(label, state = '') {
  elements['connection-label'].textContent = label;
  elements['connection-label'].parentElement.className = `connection ${state}`;
}

function setSaveState(label) {
  elements['save-state'].textContent = label;
}

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

function sanitizeRichHtml(html) {
  const parsed = new DOMParser().parseFromString(String(html ?? ''), 'text/html');
  const allowedTags = new Set(['b', 'blockquote', 'br', 'div', 'em', 'font', 'i', 'li', 'ol', 'p', 's', 'span', 'strong', 'u', 'ul']);
  const sizeMap = { '1': '10px', '2': '13px', '3': '16px', '4': '18px', '5': '24px', '6': '32px', '7': '48px' };
  const namedSizeMap = { 'xx-small': '10px', 'x-small': '10px', small: '13px', medium: '16px', large: '18px', 'x-large': '24px', 'xx-large': '32px', 'xxx-large': '48px' };

  const safeColor = (value) => {
    if (/^#[\da-f]{3,8}$/i.test(value)) return value;
    const rgb = value.match(/^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i);
    return rgb && rgb.slice(1).every((channel) => Number(channel) <= 255)
      ? `rgb(${rgb.slice(1).join(', ')})`
      : '';
  };

  const cleanNode = (node) => {
    if (node.nodeType === Node.TEXT_NODE) return document.createTextNode(node.textContent ?? '');
    if (node.nodeType !== Node.ELEMENT_NODE) return document.createDocumentFragment();

    const tag = node.tagName.toLowerCase();
    const output = document.createDocumentFragment();
    if (!allowedTags.has(tag)) {
      if (!['script', 'style', 'iframe', 'object', 'embed'].includes(tag)) {
        for (const child of node.childNodes) output.append(cleanNode(child));
      }
      return output;
    }

    const element = document.createElement(tag === 'font' ? 'span' : tag);
    const color = tag === 'font' ? node.getAttribute('color') : node.style.color;
    if (color) element.style.color = safeColor(color);

    const family = tag === 'font' ? node.getAttribute('face') : node.style.fontFamily;
    const normalizedFamily = family?.split(',')[0].replace(/["']/g, '').trim();
    if (allowedFonts.has(normalizedFamily)) element.style.fontFamily = normalizedFamily;

    const rawSize = tag === 'font' ? sizeMap[node.getAttribute('size')] : node.style.fontSize;
    const size = namedSizeMap[rawSize] ?? rawSize;
    if (size && /^(10|13|16|18|24|32|48)px$/.test(size)) element.style.fontSize = size;
    for (const child of node.childNodes) element.append(cleanNode(child));
    return element;
  };

  const clean = document.createDocumentFragment();
  for (const child of parsed.body.childNodes) clean.append(cleanNode(child));
  const wrapper = document.createElement('div');
  wrapper.append(clean);
  return wrapper.innerHTML;
}

function plainTextToHtml(text = '') {
  return escapeHtml(text).replace(/\r\n?/g, '\n').replace(/\n/g, '<br>');
}

function getEditorText() {
  return elements['body-input'].innerText.replace(/\r/g, '');
}

function formatDate(value, includeTime = false) {
  if (!value) return '';
  const date = new Date(value);
  return new Intl.DateTimeFormat('vi-VN', includeTime
    ? { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }
    : { day: 'numeric', month: 'short' }).format(date);
}

function renderNotes() {
  const query = elements['search-input'].value.trim().toLocaleLowerCase('vi');
  const filtered = [...notes]
    .sort((a, b) => Number(Boolean(b.is_pinned)) - Number(Boolean(a.is_pinned))
      || new Date(b.updated_at) - new Date(a.updated_at))
    .filter((note) => `${note.title} ${note.body}`.toLocaleLowerCase('vi').includes(query));
  elements['note-count'].textContent = String(notes.length);

  if (filtered.length === 0) {
    elements['notes-list'].innerHTML = `<p class="list-empty">${query ? 'Không tìm thấy ghi chú phù hợp.' : 'Chưa có ghi chú. Nhấn dấu + để bắt đầu.'}</p>`;
    return;
  }

  elements['notes-list'].innerHTML = filtered.map((note) => `
    <div class="note-row">
      <button class="note-item${note.id === activeNote?.id ? ' is-active' : ''}" type="button" data-note-id="${escapeHtml(note.id)}">
        <span class="note-item-title">${note.is_pinned ? '<span class="note-pin-badge">Đã ghim</span>' : ''}${escapeHtml(note.title || 'Ghi chú chưa có tiêu đề')}</span>
        <span class="note-item-preview">${escapeHtml((note.body || 'Chưa có nội dung').replace(/\s+/g, ' '))}</span>
        <span class="note-item-date">${escapeHtml(formatDate(note.updated_at))}</span>
      </button>
      <button class="note-pin-toggle" type="button" data-pin-note-id="${escapeHtml(note.id)}" aria-label="${note.is_pinned ? 'Bỏ ghim' : 'Ghim'} note" aria-pressed="${Boolean(note.is_pinned)}" title="${note.is_pinned ? 'Bỏ ghim note' : 'Ghim note lên đầu'}">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 4 8 0-1 6 3 3v2H6v-2l3-3-1-6ZM12 15v6" /></svg>
      </button>
      <button class="note-history-toggle" type="button" data-history-note-id="${escapeHtml(note.id)}" aria-label="Xem lịch sử chỉnh sửa của note" title="Lịch sử chỉnh sửa">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 2.64-6.36L3 8" /><path d="M3 3v5h5m4-1v5l3 2" /></svg>
      </button>
    </div>`).join('');
}

function renderEditor(note) {
  activeNote = note;
  const hasNote = Boolean(note);
  elements['empty-state'].hidden = hasNote;
  elements['note-editor'].hidden = !hasNote;
  elements['delete-note-button'].hidden = !hasNote;
  elements['pin-note-button'].hidden = !hasNote;
  elements['pin-note-button'].setAttribute('aria-pressed', String(Boolean(note?.is_pinned)));
  elements['pin-note-button'].title = note?.is_pinned ? 'Bỏ ghim note' : 'Ghim note lên đầu';
  elements['pin-note-button'].setAttribute('aria-label', elements['pin-note-button'].title);
  elements['editor-breadcrumb'].textContent = note?.title || 'Chưa chọn';
  elements['conflict-message'].hidden = true;
  elements['image-error'].hidden = true;
  elements['image-status'].textContent = '';
  elements['image-input'].disabled = !hasNote;
  elements['add-image-button'].disabled = !hasNote;
  elements['pin-images-button'].disabled = !hasNote;
  elements['pin-images-button'].setAttribute('aria-pressed', String(Boolean(note?.images_locked)));
  elements['pin-images-button'].title = note?.images_locked ? 'Mở ghim ảnh để chỉnh sửa' : 'Ghim ảnh để cố định vị trí';
  elements['pin-images-button'].setAttribute('aria-label', elements['pin-images-button'].title);
  elements['pin-images-button'].querySelector('span').textContent = note?.images_locked ? 'Mở ghim ảnh' : 'Ghim ảnh';
  drawingTool = null;
  elements['pen-mode-button'].setAttribute('aria-pressed', 'false');
  elements['highlight-mode-button'].setAttribute('aria-pressed', 'false');
  elements['note-paper'].classList.remove('is-drawing');
  updateStrokeButtons();
  if (note) {
    elements['title-input'].value = note.title ?? '';
    elements['body-input'].innerHTML = note.body_html
      ? sanitizeRichHtml(note.body_html)
      : plainTextToHtml(note.body ?? '');
    elements['editor-date'].textContent = `Cập nhật ${formatDate(note.updated_at, true)}`;
    isDirty = false;
    setSaveState('Đã đồng bộ');
  }
  renderImages(note);
  renderStrokes();
  renderNotes();
}

function renderImages(note) {
  const images = note ? noteImages.filter((image) => image.note_id === note.id) : [];
  elements['image-gallery'].innerHTML = images.map((image) => {
    const { data } = client.storage.from(IMAGE_BUCKET).getPublicUrl(image.storage_path);
    const positionX = Math.min(100, Math.max(0, Number(image.position_x) || 0));
    const positionY = Math.min(100, Math.max(0, Number(image.position_y) || 0));
    const width = Math.min(80, Math.max(10, Number(image.width_percent) || 27));
    const rotation = Number(image.rotation_degrees) || 0;
    return `
      <figure class="image-attachment${note?.images_locked ? ' is-locked' : ''}" data-image-id="${escapeHtml(image.id)}" style="left:${positionX}%;top:${positionY}%;width:${width}%;transform:rotate(${rotation}deg)">
        <img src="${escapeHtml(data.publicUrl)}" alt="Ảnh đính kèm" draggable="false" loading="lazy" />
        <button class="remove-image-button" type="button" data-remove-image-id="${escapeHtml(image.id)}" aria-label="Gỡ ảnh" title="Gỡ ảnh">×</button>
        <button class="image-handle rotate-handle" type="button" data-image-action="rotate" aria-label="Xoay ảnh" title="Kéo để xoay">↻</button>
        <button class="image-handle resize-handle" type="button" data-image-action="resize" aria-label="Đổi kích thước ảnh" title="Kéo để phóng to/thu nhỏ"></button>
      </figure>`;
  }).join('');
}

function updateStrokeButtons() {
  const strokes = noteStrokes.filter((stroke) => stroke.note_id === activeNote?.id);
  elements['undo-stroke-button'].disabled = !strokes.some((stroke) => stroke.is_visible !== false);
  elements['redo-stroke-button'].disabled = !strokes.some((stroke) => stroke.is_visible === false);
}

function renderStrokes() {
  const canvas = elements['ink-canvas'];
  const paper = elements['note-paper'];
  const context = canvas.getContext('2d');
  const bounds = paper.getBoundingClientRect();
  const pixelRatio = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(bounds.width * pixelRatio));
  canvas.height = Math.max(1, Math.round(bounds.height * pixelRatio));
  if (!context || !bounds.width || !bounds.height) return;
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);

  for (const stroke of noteStrokes.filter((item) => item.note_id === activeNote?.id && item.is_visible !== false)) {
    if (!Array.isArray(stroke.points) || stroke.points.length < 2) continue;
    const points = stroke.points.filter((point) => point && Number.isFinite(point.x) && Number.isFinite(point.y));
    if (points.length < 2) continue;
    context.beginPath();
    context.strokeStyle = stroke.color;
    context.lineWidth = Math.min(20, Math.max(1, Number(stroke.stroke_width) || 3));
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.moveTo(Math.min(1, Math.max(0, points[0].x)) * bounds.width, Math.min(1, Math.max(0, points[0].y)) * bounds.height);
    for (const point of points.slice(1)) {
      context.lineTo(Math.min(1, Math.max(0, point.x)) * bounds.width, Math.min(1, Math.max(0, point.y)) * bounds.height);
    }
    context.stroke();
  }
  if (activeStroke?.noteId === activeNote?.id) {
    for (let index = 1; index < activeStroke.points.length; index += 1) {
      drawStrokeSegment(activeStroke.points[index - 1], activeStroke.points[index], activeStroke);
    }
    if (activeStroke.points.length === 1) drawStrokeSegment(activeStroke.points[0], activeStroke.points[0], activeStroke);
  }
}

function setDrawingTool(tool) {
  drawingTool = drawingTool === tool ? null : tool;
  elements['pen-mode-button'].setAttribute('aria-pressed', String(drawingTool === 'pen'));
  elements['highlight-mode-button'].setAttribute('aria-pressed', String(drawingTool === 'highlight'));
  elements['note-paper'].classList.toggle('is-drawing', Boolean(drawingTool));
}

async function openNoteHistory(noteId, sourceButton) {
  let note = notes.find((item) => item.id === noteId);
  if (!note || !client) return;
  if (activeNote?.id === noteId && isDirty) {
    await saveNote();
    if (isDirty) return;
    note = notes.find((item) => item.id === noteId) ?? note;
  }

  sourceButton.disabled = true;
  elements['history-note-title'].textContent = note.title || 'Ghi chú chưa có tiêu đề';
  elements['history-status'].textContent = 'Đang tải lịch sử...';
  elements['history-list'].replaceChildren();
  if (!elements['history-dialog'].open) elements['history-dialog'].showModal();

  const { data, error } = await client
    .from('note_edit_history')
    .select('id, summary, created_at')
    .eq('note_id', noteId)
    .not('summary', 'is', null)
    .order('created_at', { ascending: false })
    .limit(30);
  sourceButton.disabled = false;
  if (error) {
    elements['history-status'].textContent = `Không tải được lịch sử: ${error.message}`;
    return;
  }
  if (!data.length) {
    elements['history-status'].textContent = 'Chưa có phiên chỉnh sửa đã kết thúc. Nhật ký được ghi khi đóng trang.';
    return;
  }

  elements['history-status'].textContent = `${data.length} phiên gần nhất; phiên hiện tại sẽ được ghi khi đóng trang.`;
  elements['history-list'].innerHTML = data.map((version) => `
    <article class="history-entry">
      <time datetime="${escapeHtml(version.created_at)}">${escapeHtml(formatDate(version.created_at, true))}</time>
      <p>${escapeHtml(version.summary)}</p>
    </article>`).join('');
}

function rememberEditorRange() {
  const selection = window.getSelection();
  if (selection?.rangeCount && elements['body-input'].contains(selection.anchorNode)) {
    editorRange = selection.getRangeAt(0).cloneRange();
  }
}

function applyEditorFormat(command, value = null) {
  const savedRange = editorRange?.cloneRange();
  elements['body-input'].focus();
  if (savedRange && elements['body-input'].contains(savedRange.commonAncestorContainer)) {
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(savedRange);
  }
  document.execCommand(command, false, value);
  rememberEditorRange();
  queueSave();
}

function paperPoint(event) {
  const bounds = elements['ink-canvas'].getBoundingClientRect();
  return {
    x: Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width)),
    y: Math.min(1, Math.max(0, (event.clientY - bounds.top) / bounds.height))
  };
}

function drawStrokeSegment(from, to, stroke) {
  const bounds = elements['ink-canvas'].getBoundingClientRect();
  const context = elements['ink-canvas'].getContext('2d');
  context.beginPath();
  context.strokeStyle = stroke.color;
  context.fillStyle = stroke.color;
  context.lineWidth = stroke.stroke_width;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.moveTo(from.x * bounds.width, from.y * bounds.height);
  context.lineTo(to.x * bounds.width, to.y * bounds.height);
  context.stroke();
  if (from.x === to.x && from.y === to.y) {
    context.beginPath();
    context.arc(from.x * bounds.width, from.y * bounds.height, stroke.stroke_width / 2, 0, Math.PI * 2);
    context.fill();
  }
}

async function finishStroke(event) {
  if (!activeStroke || event.pointerId !== activeStroke.pointerId) return;
  const stroke = activeStroke;
  activeStroke = null;
  if (stroke.points.length === 1) stroke.points.push({ ...stroke.points[0] });

  const { error: clearRedoError } = await client
    .from('note_strokes')
    .delete()
    .eq('note_id', stroke.noteId)
    .eq('is_visible', false);
  if (clearRedoError) {
    showImageError(`Không thể tạo nét mới sau khi hoàn tác: ${clearRedoError.message}`);
    renderStrokes();
    return;
  }
  noteStrokes = noteStrokes.filter((item) => item.note_id !== stroke.noteId || item.is_visible !== false);
  const { data, error } = await client.from('note_strokes').insert({
    note_id: stroke.noteId,
    points: stroke.points,
    color: stroke.color,
    stroke_width: stroke.stroke_width,
    is_visible: true
  }).select().single();
  if (error) {
    showImageError(`Không lưu được nét viết tay: ${error.message}`);
    renderStrokes();
    return;
  }
  noteStrokes = [...noteStrokes.filter((item) => item.id !== data.id), data];
  recordNoteEditAction(stroke.noteId, stroke.tool === 'highlight' ? 'highlightsAdded' : 'strokesAdded');
  renderStrokes();
  updateStrokeButtons();
}

async function setLastStrokeVisibility(isVisible) {
  if (!activeNote || !client) return;
  const noteId = activeNote.id;
  const strokes = noteStrokes
    .filter((stroke) => stroke.note_id === noteId
      && (isVisible ? stroke.is_visible === false : stroke.is_visible !== false))
    .sort((a, b) => {
      const aTime = new Date(isVisible ? a.updated_at : a.created_at).getTime();
      const bTime = new Date(isVisible ? b.updated_at : b.created_at).getTime();
      return bTime - aTime;
    });
  const stroke = strokes[0];
  if (!stroke) return;

  const { data, error } = await client
    .from('note_strokes')
    .update({ is_visible: isVisible, updated_at: new Date().toISOString() })
    .eq('id', stroke.id)
    .select()
    .single();
  if (error) {
    showImageError(`${isVisible ? 'Không làm lại được nét' : 'Không thể hoàn tác nét'}: ${error.message}`);
    return;
  }
  noteStrokes = noteStrokes.map((item) => item.id === data.id ? data : item);
  recordNoteEditAction(noteId, isVisible ? 'strokesRedone' : 'strokesUndone');
  renderStrokes();
  updateStrokeButtons();
}

async function loadNotes(preferredId = activeNote?.id) {
  if (!client) return;
  const [notesResult, imagesResult, strokesResult] = await Promise.all([
    client.from('notes').select('*').order('updated_at', { ascending: false }),
    client.from('note_images').select('*').order('created_at', { ascending: true }),
    client.from('note_strokes').select('*').order('created_at', { ascending: true })
  ]);
  if (notesResult.error) throw notesResult.error;
  if (imagesResult.error) throw imagesResult.error;
  if (strokesResult.error) throw strokesResult.error;
  notes = notesResult.data ?? [];
  noteImages = imagesResult.data ?? [];
  noteStrokes = strokesResult.data ?? [];
  const nextActive = notes.find((note) => note.id === preferredId) ?? notes[0] ?? null;
  renderEditor(nextActive);
}

async function saveNote() {
  if (!activeNote || !client || !isDirty) return;
  clearTimeout(saveTimer);
  const noteId = activeNote.id;
  const savedRevision = editRevision;
  const patch = {
    title: elements['title-input'].value.trim(),
    body: getEditorText(),
    body_html: sanitizeRichHtml(elements['body-input'].innerHTML),
    updated_at: new Date().toISOString()
  };
  setSaveState('Đang lưu...');

  const { data, error } = await client.from('notes').update(patch).eq('id', noteId).select().single();
  if (error) {
    setSaveState('Chưa lưu được');
    setConnection('Lỗi đồng bộ', 'is-error');
    showImageError(`Chưa lưu được ghi chú: ${error.message}`);
    return;
  }

  notes = [data, ...notes.filter((note) => note.id !== noteId)];
  if (activeNote?.id === noteId) {
    activeNote = data;
    isDirty = editRevision !== savedRevision;
    elements['editor-breadcrumb'].textContent = data.title || 'Chưa có tiêu đề';
    elements['editor-date'].textContent = `Cập nhật ${formatDate(data.updated_at, true)}`;
    setSaveState(isDirty ? 'Đang nhập...' : 'Đã đồng bộ');
    renderNotes();
    if (isDirty) saveTimer = setTimeout(saveNote, 0);
    else elements['conflict-message'].hidden = true;
  }
}

function queueSave() {
  if (!activeNote) return;
  trackNoteEditSession();
  editRevision += 1;
  isDirty = true;
  elements['editor-breadcrumb'].textContent = elements['title-input'].value || 'Chưa có tiêu đề';
  setSaveState('Đang nhập...');
  renderNotes();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNote, 650);
}

function getWordChanges(beforeText, afterText) {
  const before = String(beforeText ?? '').match(/\S+/gu) ?? [];
  const after = String(afterText ?? '').match(/\S+/gu) ?? [];
  const columns = after.length + 1;
  if ((before.length + 1) * columns > 1000000) {
    let prefix = 0;
    while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix += 1;
    let suffix = 0;
    while (suffix < before.length - prefix && suffix < after.length - prefix
      && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix += 1;
    const change = { removed: before.slice(prefix, before.length - suffix), added: after.slice(prefix, after.length - suffix) };
    return change.removed.length || change.added.length ? [change] : [];
  }

  const rows = before.length + 1;
  const lengths = new Uint32Array(rows * columns);
  for (let beforeIndex = before.length - 1; beforeIndex >= 0; beforeIndex -= 1) {
    for (let afterIndex = after.length - 1; afterIndex >= 0; afterIndex -= 1) {
      const cell = beforeIndex * columns + afterIndex;
      lengths[cell] = before[beforeIndex] === after[afterIndex]
        ? lengths[(beforeIndex + 1) * columns + afterIndex + 1] + 1
        : Math.max(lengths[(beforeIndex + 1) * columns + afterIndex], lengths[beforeIndex * columns + afterIndex + 1]);
    }
  }

  const changes = [];
  let current = null;
  let beforeIndex = 0;
  let afterIndex = 0;
  const finishChange = () => {
    if (current) changes.push(current);
    current = null;
  };
  while (beforeIndex < before.length || afterIndex < after.length) {
    if (beforeIndex < before.length && afterIndex < after.length && before[beforeIndex] === after[afterIndex]) {
      finishChange();
      beforeIndex += 1;
      afterIndex += 1;
    } else if (afterIndex < after.length
      && (beforeIndex === before.length
        || lengths[beforeIndex * columns + afterIndex + 1] >= lengths[(beforeIndex + 1) * columns + afterIndex])) {
      current ??= { removed: [], added: [] };
      current.added.push(after[afterIndex]);
      afterIndex += 1;
    } else {
      current ??= { removed: [], added: [] };
      current.removed.push(before[beforeIndex]);
      beforeIndex += 1;
    }
  }
  finishChange();
  return changes;
}

function quoteChangedWords(words) {
  const text = words.join(' ').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `"${text.length > 90 ? `${text.slice(0, 87)}...` : text}"`;
}

function summarizeNoteEdit(before, after, actions = {}) {
  const changes = [];
  const wordChanges = getWordChanges(before.body, after.body);
  for (const change of wordChanges.slice(0, 5)) {
    if (change.added.length && !change.removed.length) {
      changes.push(`thêm ${change.added.length} từ ${quoteChangedWords(change.added)}`);
    } else if (change.removed.length && !change.added.length) {
      changes.push(`xóa ${change.removed.length} từ ${quoteChangedWords(change.removed)}`);
    } else if (change.added.length || change.removed.length) {
      changes.push(`thay ${change.removed.length} từ ${quoteChangedWords(change.removed)} bằng ${change.added.length} từ ${quoteChangedWords(change.added)}`);
    }
  }
  if (before.body !== after.body && wordChanges.length === 0) {
    changes.push('điều chỉnh khoảng trắng hoặc cách xuống dòng');
  }
  if (before.title !== after.title) {
    changes.push(`đổi tiêu đề thành "${after.title || 'không có tiêu đề'}"`);
  }
  const beforeHtml = sanitizeRichHtml(before.body_html || plainTextToHtml(before.body));
  const afterHtml = sanitizeRichHtml(after.body_html || plainTextToHtml(after.body));
  if (before.body === after.body && beforeHtml !== afterHtml) changes.push('thay đổi định dạng nội dung');
  const actionLabels = {
    imagesAdded: (count) => `thêm ${count} ảnh đính kèm`,
    imagesRemoved: (count) => `gỡ ${count} ảnh đính kèm`,
    imagesMoved: (count) => `di chuyển ${count} ảnh`,
    imagesResized: (count) => `đổi kích thước ${count} ảnh`,
    imagesRotated: (count) => `xoay ${count} ảnh`,
    imagesLocked: (count) => count === 1 ? 'ghim ảnh cố định' : `ghim ảnh cố định ${count} lần`,
    imagesUnlocked: (count) => count === 1 ? 'mở ghim ảnh' : `mở ghim ảnh ${count} lần`,
    strokesAdded: (count) => `thêm ${count} nét viết tay`,
    highlightsAdded: (count) => `thêm ${count} nét highlight`,
    strokesUndone: (count) => `hoàn tác ${count} nét`,
    strokesRedone: (count) => `làm lại ${count} nét`,
    notesPinned: (count) => count === 1 ? 'ghim note' : `ghim note ${count} lần`,
    notesUnpinned: (count) => count === 1 ? 'bỏ ghim note' : `bỏ ghim note ${count} lần`
  };
  for (const [key, describe] of Object.entries(actionLabels)) {
    if (actions[key]) changes.push(describe(actions[key]));
  }
  if (!changes.length) return '';
  const extraChanges = wordChanges.length > 5 ? `; cùng ${wordChanges.length - 5} thay đổi khác` : '';
  const summary = `Tôi đã ${changes.join('; đồng thời ')}${extraChanges}.`;
  return summary.length > 390 ? `${summary.slice(0, 387)}...` : summary;
}

function trackNoteEditSession() {
  const noteId = activeNote.id;
  const latest = {
    title: elements['title-input'].value.trim(),
    body: getEditorText(),
    body_html: sanitizeRichHtml(elements['body-input'].innerHTML)
  };
  let session = noteEditSessions.get(noteId);
  if (!session) {
    session = {
      before: {
        title: activeNote.title ?? '',
        body: activeNote.body ?? '',
        body_html: activeNote.body_html
      },
      after: latest,
      actions: {}
    };
    noteEditSessions.set(noteId, session);
  } else {
    session.after = latest;
  }
}

function recordNoteEditAction(noteId, action) {
  let session = noteEditSessions.get(noteId);
  if (!session) {
    const note = notes.find((item) => item.id === noteId);
    if (!note) return;
    const snapshot = { title: note.title ?? '', body: note.body ?? '', body_html: note.body_html };
    session = { before: snapshot, after: snapshot, actions: {} };
    noteEditSessions.set(noteId, session);
  }
  session.actions[action] = (session.actions[action] ?? 0) + 1;
}

function finalizeNoteEditSession() {
  if (editSessionFinalized) return;
  editSessionFinalized = true;
  if (!configured) return;

  const entries = [];
  for (const [noteId, session] of noteEditSessions) {
    const summary = summarizeNoteEdit(session.before, session.after, session.actions);
    if (summary) entries.push({ note_id: noteId, summary });
  }
  if (!entries.length) return;
  if (entries.length > 50) {
    console.error('Lịch sử chỉnh sửa chưa được lưu: phiên này có quá 50 ghi chú đã thay đổi.');
    return;
  }

  const body = JSON.stringify({ p_session_id: editSessionId, p_entries: entries });
  if (new Blob([body]).size > 60000) {
    console.error('Lịch sử chỉnh sửa chưa được lưu: dữ liệu phiên vượt quá giới hạn gửi khi đóng trang.');
    return;
  }
  void fetch(`${config.supabaseUrl}/rest/v1/rpc/log_note_edit_session`, {
    method: 'POST',
    headers: {
      apikey: config.supabaseAnonKey,
      Authorization: `Bearer ${config.supabaseAnonKey}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal'
    },
    body,
    keepalive: true
  }).then(async (response) => {
    if (!response.ok) {
      console.error(`Không lưu được lịch sử chỉnh sửa khi đóng trang: ${await response.text()}`);
    }
  }).catch((error) => {
    console.error('Không lưu được lịch sử chỉnh sửa khi đóng trang.', error);
  });
}

async function togglePin(noteId = activeNote?.id, sourceButton = elements['pin-note-button']) {
  const note = notes.find((item) => item.id === noteId);
  if (!note || !client) return;
  if (activeNote?.id === noteId && isDirty) {
    await saveNote();
    if (isDirty) return;
  }

  sourceButton.disabled = true;
  const { data, error } = await client
    .from('notes')
    .update({ is_pinned: !note.is_pinned })
    .eq('id', noteId)
    .select()
    .single();
  sourceButton.disabled = false;
  if (error) {
    setSaveState('Chưa ghim được');
    showImageError(`Không đổi được trạng thái ghim: ${error.message}`);
    return;
  }
  notes = [data, ...notes.filter((note) => note.id !== noteId)];
  if (activeNote?.id === noteId) {
    activeNote = data;
    elements['pin-note-button'].setAttribute('aria-pressed', String(Boolean(data.is_pinned)));
    elements['pin-note-button'].title = data.is_pinned ? 'Bỏ ghim note' : 'Ghim note lên đầu';
    elements['pin-note-button'].setAttribute('aria-label', elements['pin-note-button'].title);
  }
  recordNoteEditAction(noteId, data.is_pinned ? 'notesPinned' : 'notesUnpinned');
  renderNotes();
}

async function toggleImageLock() {
  if (!activeNote || !client) return;
  if (isDirty) {
    await saveNote();
    if (isDirty) return;
  }
  const note = activeNote;
  const button = elements['pin-images-button'];
  button.disabled = true;
  const { data, error } = await client
    .from('notes')
    .update({ images_locked: !note.images_locked })
    .eq('id', note.id)
    .select()
    .single();
  button.disabled = false;
  if (error) {
    setSaveState('Chưa ghim ảnh được');
    showImageError(`Không đổi được trạng thái ghim ảnh: ${error.message}`);
    return;
  }
  notes = [data, ...notes.filter((item) => item.id !== note.id)];
  activeNote = data;
  button.setAttribute('aria-pressed', String(Boolean(data.images_locked)));
  button.title = data.images_locked ? 'Mở ghim ảnh để chỉnh sửa' : 'Ghim ảnh để cố định vị trí';
  button.setAttribute('aria-label', button.title);
  button.querySelector('span').textContent = data.images_locked ? 'Mở ghim ảnh' : 'Ghim ảnh';
  renderImages(data);
  recordNoteEditAction(note.id, data.images_locked ? 'imagesLocked' : 'imagesUnlocked');
  renderNotes();
}

async function createNote() {
  if (!client) return;
  if (isDirty) await saveNote();
  const { data, error } = await client.from('notes').insert({ title: '', body: '' }).select().single();
  if (error) {
    setSaveState('Chưa tạo được');
    return;
  }
  notes = [data, ...notes];
  renderEditor(data);
  elements['title-input'].focus();
}

function showImageError(message) {
  elements['image-error'].textContent = message;
  elements['image-error'].hidden = false;
}

function createImageId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function createEditSessionId() {
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else {
    for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function addImages(files) {
  if (!activeNote || !client || files.length === 0) return;
  const noteId = activeNote.id;
  const selectedFiles = Array.from(files);
  const invalidFile = selectedFiles.find((file) => !IMAGE_EXTENSIONS[file.type] || file.size > MAX_IMAGE_SIZE);
  if (invalidFile) {
    showImageError(!IMAGE_EXTENSIONS[invalidFile.type]
      ? 'Chỉ hỗ trợ ảnh JPEG, PNG, WebP, GIF, AVIF hoặc HEIC.'
      : 'Mỗi ảnh cần có dung lượng tối đa 8 MB.');
    return;
  }

  elements['image-error'].hidden = true;
  elements['add-image-button'].disabled = true;
  elements['image-status'].textContent = 'Đang tải ảnh lên...';
  let uploadedCount = 0;

  try {
    for (const file of selectedFiles) {
      const path = `${noteId}/${createImageId()}.${IMAGE_EXTENSIONS[file.type]}`;
      const { error: uploadError } = await client.storage.from(IMAGE_BUCKET).upload(path, file, {
        contentType: file.type,
        upsert: false
      });
      if (uploadError) throw uploadError;

      const imageIndex = noteImages.filter((image) => image.note_id === noteId).length;
      const positionX = 62 - (imageIndex % 3) * 26;
      const positionY = Math.min(70, 20 + Math.floor(imageIndex / 3) * 18);
      const { data, error: insertError } = await client
        .from('note_images')
        .insert({ note_id: noteId, storage_path: path, position_x: positionX, position_y: positionY })
        .select()
        .single();
      if (insertError) {
        const { error: cleanupError } = await client.storage.from(IMAGE_BUCKET).remove([path]);
        throw new Error(cleanupError
          ? `${insertError.message} (Không dọn được tệp ảnh tải lên dở: ${cleanupError.message})`
          : insertError.message);
      }

      noteImages = [...noteImages.filter((image) => image.id !== data.id), data];
      uploadedCount += 1;
      recordNoteEditAction(noteId, 'imagesAdded');
      if (activeNote?.id === noteId) renderImages(activeNote);
    }

    elements['image-status'].textContent = `Đã tải lên ${uploadedCount} ảnh`;
  } catch (error) {
    showImageError(`Không tải được ảnh: ${error.message}`);
    elements['image-status'].textContent = uploadedCount
      ? `Đã tải lên ${uploadedCount} ảnh`
      : '';
  } finally {
    elements['add-image-button'].disabled = !activeNote;
  }
}

async function removeImage(imageId) {
  const image = noteImages.find((item) => item.id === imageId && item.note_id === activeNote?.id);
  if (!image || !client) return;

  const { error: deleteError } = await client.from('note_images').delete().eq('id', image.id);
  if (deleteError) {
    showImageError(`Không gỡ được ảnh: ${deleteError.message}`);
    return;
  }

  noteImages = noteImages.filter((item) => item.id !== image.id);
  recordNoteEditAction(image.note_id, 'imagesRemoved');
  renderImages(activeNote);
  const { error: storageError } = await client.storage.from(IMAGE_BUCKET).remove([image.storage_path]);
  if (storageError) showImageError(`Đã gỡ ảnh khỏi ghi chú nhưng chưa xóa được tệp: ${storageError.message}`);
}

function updateDraggedImage(event) {
  if (!imageDrag || event.pointerId !== imageDrag.pointerId) return;
  const paperRect = elements['note-paper'].getBoundingClientRect();
  const deltaX = event.clientX - imageDrag.startClientX;
  const deltaY = event.clientY - imageDrag.startClientY;

  if (imageDrag.action === 'move') {
    const maxLeft = Math.max(0, paperRect.width - imageDrag.startWidth);
    const maxTop = Math.max(0, paperRect.height - imageDrag.startHeight);
    const left = Math.min(maxLeft, Math.max(0, paperRect.width * imageDrag.startX / 100 + deltaX));
    const top = Math.min(maxTop, Math.max(0, paperRect.height * imageDrag.startY / 100 + deltaY));
    imageDrag.element.style.left = `${left / paperRect.width * 100}%`;
    imageDrag.element.style.top = `${top / paperRect.height * 100}%`;
  } else if (imageDrag.action === 'resize') {
    const diagonal = imageDrag.startWidth ** 2 + imageDrag.startHeight ** 2;
    const scaleDelta = diagonal
      ? (deltaX * imageDrag.startWidth + deltaY * imageDrag.startHeight) / diagonal
      : deltaX / imageDrag.startWidth;
    const width = Math.min(paperRect.width * 0.8, Math.max(90, imageDrag.startWidth * (1 + scaleDelta)));
    imageDrag.element.style.width = `${width / paperRect.width * 100}%`;
    const left = Math.min(Math.max(0, paperRect.width - width), paperRect.width * imageDrag.startX / 100);
    imageDrag.element.style.left = `${left / paperRect.width * 100}%`;
  } else if (imageDrag.action === 'rotate') {
    const angle = Math.atan2(event.clientY - imageDrag.centerY, event.clientX - imageDrag.centerX) * 180 / Math.PI;
    imageDrag.element.style.transform = `rotate(${imageDrag.startRotation + angle - imageDrag.startAngle}deg)`;
  }
}

async function saveDraggedImage(event) {
  if (!imageDrag || event.pointerId !== imageDrag.pointerId) return;
  const draggedImage = imageDrag;
  imageDrag = null;
  draggedImage.element.classList.remove('is-dragging');
  const image = noteImages.find((item) => item.id === draggedImage.id);
  if (!image) return;

  const transform = {
    position_x: parseFloat(draggedImage.element.style.left),
    position_y: parseFloat(draggedImage.element.style.top),
    width_percent: parseFloat(draggedImage.element.style.width),
    rotation_degrees: Number(draggedImage.element.style.transform.match(/-?[\d.]+/)?.[0] ?? 0)
  };
  if (Math.abs(transform.position_x - draggedImage.startX) < 0.01
    && Math.abs(transform.position_y - draggedImage.startY) < 0.01
    && Math.abs(transform.width_percent - draggedImage.startWidthPercent) < 0.01
    && Math.abs(transform.rotation_degrees - draggedImage.startRotation) < 0.01) return;
  const { data, error } = await client.from('note_images').update(transform).eq('id', image.id).select().single();
  if (error) {
    showImageError(`Không lưu được thay đổi ảnh: ${error.message}`);
    renderImages(activeNote);
    return;
  }
  noteImages = noteImages.map((item) => item.id === data.id ? data : item);
  if (Math.abs(transform.position_x - draggedImage.startX) >= 0.01
    || Math.abs(transform.position_y - draggedImage.startY) >= 0.01) {
    recordNoteEditAction(image.note_id, 'imagesMoved');
  }
  if (Math.abs(transform.width_percent - draggedImage.startWidthPercent) >= 0.01) {
    recordNoteEditAction(image.note_id, 'imagesResized');
  }
  if (Math.abs(transform.rotation_degrees - draggedImage.startRotation) >= 0.01) {
    recordNoteEditAction(image.note_id, 'imagesRotated');
  }
}

async function removeNote() {
  if (!activeNote || !client) return;
  if (!window.confirm('Xóa ghi chú này khỏi cuốn sổ chung?')) return;
  const removedNoteId = activeNote.id;
  const imagePaths = noteImages
    .filter((image) => image.note_id === removedNoteId)
    .map((image) => image.storage_path);
  const { error } = await client.from('notes').delete().eq('id', activeNote.id);
  if (error) {
    setSaveState('Chưa xóa được');
    return;
  }
  notes = notes.filter((note) => note.id !== removedNoteId);
  noteImages = noteImages.filter((image) => image.note_id !== removedNoteId);
  renderEditor(notes[0] ?? null);
  if (imagePaths.length) {
    const { error: storageError } = await client.storage.from(IMAGE_BUCKET).remove(imagePaths);
    if (storageError) setSaveState(`Đã xóa ghi chú nhưng chưa dọn được ảnh: ${storageError.message}`);
  }
}

function subscribeToNotes() {
  if (realtimeChannel) client.removeChannel(realtimeChannel);
  const refreshNotes = async (payload) => {
    if (payload.eventType === 'UPDATE') {
      const updatedNote = payload.new;
      if (updatedNote.id !== activeNote?.id) {
        notes = [updatedNote, ...notes.filter((note) => note.id !== updatedNote.id)];
        renderNotes();
        return;
      }

      const sameDraft = updatedNote.title === elements['title-input'].value.trim()
        && updatedNote.body === getEditorText()
        && (!updatedNote.body_html || sanitizeRichHtml(updatedNote.body_html) === sanitizeRichHtml(elements['body-input'].innerHTML));
      if (isDirty && !sameDraft) {
        elements['conflict-message'].hidden = false;
        return;
      }

      const contentChanged = updatedNote.title !== activeNote.title
        || updatedNote.body !== activeNote.body
        || (updatedNote.body_html ?? null) !== (activeNote.body_html ?? null);
      notes = [updatedNote, ...notes.filter((note) => note.id !== updatedNote.id)];
      activeNote = updatedNote;
      if (contentChanged) {
        renderEditor(updatedNote);
      } else {
        elements['pin-note-button'].setAttribute('aria-pressed', String(Boolean(updatedNote.is_pinned)));
        elements['pin-note-button'].title = updatedNote.is_pinned ? 'Bỏ ghim note' : 'Ghim note lên đầu';
        elements['pin-note-button'].setAttribute('aria-label', elements['pin-note-button'].title);
        elements['pin-images-button'].setAttribute('aria-pressed', String(Boolean(updatedNote.images_locked)));
        elements['pin-images-button'].title = updatedNote.images_locked ? 'Mở ghim ảnh để chỉnh sửa' : 'Ghim ảnh để cố định vị trí';
        elements['pin-images-button'].setAttribute('aria-label', elements['pin-images-button'].title);
        elements['pin-images-button'].querySelector('span').textContent = updatedNote.images_locked ? 'Mở ghim ảnh' : 'Ghim ảnh';
        renderImages(updatedNote);
        renderNotes();
      }
      return;
    }
    await loadNotes(activeNote?.id);
  };
  const refreshImages = async () => {
    const { data, error } = await client.from('note_images').select('*').order('created_at', { ascending: true });
    if (error) {
      showImageError(`Không tải được ảnh đính kèm: ${error.message}`);
      return;
    }
    noteImages = data ?? [];
    renderImages(activeNote);
  };
  const refreshStrokes = async () => {
    const { data, error } = await client.from('note_strokes').select('*').order('created_at', { ascending: true });
    if (error) {
      showImageError(`Không tải được nét viết tay: ${error.message}`);
      return;
    }
    noteStrokes = data ?? [];
    renderStrokes();
    updateStrokeButtons();
  };
  realtimeChannel = client.channel('shared-notes-changes')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'notes' }, refreshNotes)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'note_images' }, refreshImages)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'note_strokes' }, refreshStrokes)
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') setConnection('Đang đồng bộ', 'is-online');
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') setConnection('Mất kết nối đồng bộ', 'is-error');
    });
}

async function enterApp() {
  try {
    await loadNotes();
    subscribeToNotes();
  } catch (error) {
    setConnection('Lỗi kết nối', 'is-error');
    elements['notes-list'].innerHTML = `<p class="list-empty">Không tải được ghi chú. Kiểm tra cấu hình Supabase và chạy lại <code>supabase/schema.sql</code>. ${escapeHtml(error.message)}</p>`;
  }
}

elements['new-note-button'].addEventListener('click', createNote);
elements['empty-create-button'].addEventListener('click', createNote);
elements['delete-note-button'].addEventListener('click', removeNote);
elements['pin-note-button'].addEventListener('click', togglePin);
elements['pin-images-button'].addEventListener('click', toggleImageLock);
elements['title-input'].addEventListener('input', queueSave);
elements['body-input'].addEventListener('input', queueSave);
elements['body-input'].addEventListener('keyup', rememberEditorRange);
elements['body-input'].addEventListener('mouseup', rememberEditorRange);
elements['body-input'].addEventListener('paste', (event) => {
  event.preventDefault();
  document.execCommand('insertText', false, event.clipboardData.getData('text/plain'));
});
elements['body-input'].addEventListener('drop', (event) => event.preventDefault());
document.addEventListener('selectionchange', rememberEditorRange);
elements['search-input'].addEventListener('input', renderNotes);
document.querySelectorAll('[data-format-command]').forEach((button) => {
  button.addEventListener('mousedown', (event) => event.preventDefault());
  button.addEventListener('click', () => applyEditorFormat(button.dataset.formatCommand));
});
elements['font-family-input'].addEventListener('change', (event) => applyEditorFormat('fontName', event.currentTarget.value));
elements['font-size-input'].addEventListener('change', (event) => applyEditorFormat('fontSize', event.currentTarget.value));
elements['text-color-input'].addEventListener('change', (event) => applyEditorFormat('foreColor', event.currentTarget.value));
elements['pen-mode-button'].addEventListener('click', () => setDrawingTool('pen'));
elements['highlight-mode-button'].addEventListener('click', () => setDrawingTool('highlight'));
elements['undo-stroke-button'].addEventListener('click', () => setLastStrokeVisibility(false));
elements['redo-stroke-button'].addEventListener('click', () => setLastStrokeVisibility(true));
elements['close-history-button'].addEventListener('click', () => elements['history-dialog'].close());
elements['add-image-button'].addEventListener('click', () => elements['image-input'].click());
elements['image-input'].addEventListener('change', (event) => {
  const input = event.currentTarget;
  addImages(input.files);
  input.value = '';
});
elements['image-gallery'].addEventListener('click', (event) => {
  const button = event.target.closest('[data-remove-image-id]');
  if (button) removeImage(button.dataset.removeImageId);
});
elements['image-gallery'].addEventListener('pointerdown', (event) => {
  const figure = event.target.closest('.image-attachment');
  if (!figure || activeNote?.images_locked || event.target.closest('[data-remove-image-id]')
    || (event.pointerType === 'mouse' && event.button !== 0)) return;
  const handle = event.target.closest('[data-image-action]');
  const image = noteImages.find((item) => item.id === figure.dataset.imageId);
  if (!image) return;
  const imageRect = figure.getBoundingClientRect();
  imageDrag = {
    id: figure.dataset.imageId,
    element: figure,
    pointerId: event.pointerId,
    action: handle?.dataset.imageAction ?? 'move',
    startClientX: event.clientX,
    startClientY: event.clientY,
    centerX: imageRect.left + imageRect.width / 2,
    centerY: imageRect.top + imageRect.height / 2,
    startAngle: Math.atan2(event.clientY - (imageRect.top + imageRect.height / 2), event.clientX - (imageRect.left + imageRect.width / 2)) * 180 / Math.PI,
    startX: Number(image.position_x) || 0,
    startY: Number(image.position_y) || 0,
    startWidth: figure.clientWidth,
    startHeight: figure.clientHeight,
    startWidthPercent: Number(image.width_percent) || 27,
    startRotation: Number(image.rotation_degrees) || 0
  };
  figure.classList.add('is-dragging');
  figure.setPointerCapture(event.pointerId);
  event.preventDefault();
});
elements['image-gallery'].addEventListener('pointermove', updateDraggedImage);
elements['image-gallery'].addEventListener('pointerup', saveDraggedImage);
elements['image-gallery'].addEventListener('pointercancel', saveDraggedImage);
elements['ink-canvas'].addEventListener('pointerdown', (event) => {
  if (!drawingTool || !activeNote) return;
  const point = paperPoint(event);
  activeStroke = {
    noteId: activeNote.id,
    pointerId: event.pointerId,
    tool: drawingTool,
    color: drawingTool === 'highlight' ? 'rgba(255, 215, 0, 0.38)' : elements['pen-color-input'].value,
    stroke_width: drawingTool === 'highlight' ? 18 : 3,
    points: [point]
  };
  elements['ink-canvas'].setPointerCapture(event.pointerId);
  drawStrokeSegment(point, point, activeStroke);
  event.preventDefault();
});
elements['ink-canvas'].addEventListener('pointermove', (event) => {
  if (!activeStroke || event.pointerId !== activeStroke.pointerId) return;
  const point = paperPoint(event);
  const previous = activeStroke.points[activeStroke.points.length - 1];
  activeStroke.points.push(point);
  drawStrokeSegment(previous, point, activeStroke);
});
elements['ink-canvas'].addEventListener('pointerup', finishStroke);
elements['ink-canvas'].addEventListener('pointercancel', finishStroke);
if ('ResizeObserver' in window) new ResizeObserver(renderStrokes).observe(elements['note-paper']);
window.addEventListener('resize', renderStrokes);

elements['notes-list'].addEventListener('click', async (event) => {
  const historyButton = event.target.closest('[data-history-note-id]');
  if (historyButton) {
    await openNoteHistory(historyButton.dataset.historyNoteId, historyButton);
    return;
  }
  const pinButton = event.target.closest('[data-pin-note-id]');
  if (pinButton) {
    await togglePin(pinButton.dataset.pinNoteId, pinButton);
    return;
  }
  const button = event.target.closest('[data-note-id]');
  if (!button) return;
  if (isDirty) await saveNote();
  const next = notes.find((note) => note.id === button.dataset.noteId);
  if (next) renderEditor(next);
});

elements['load-latest-button'].addEventListener('click', async () => {
  try {
    await loadNotes(activeNote?.id);
  } catch {
    setSaveState('Chưa tải được');
  }
});

elements['keep-mine-button'].addEventListener('click', () => {
  elements['conflict-message'].hidden = true;
  queueSave();
});

document.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    saveNote();
  }
  if (event.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName) && !document.activeElement.isContentEditable) {
    event.preventDefault();
    elements['search-input'].focus();
  }
});

window.addEventListener('online', () => setConnection('Đang kết nối...', ''));
window.addEventListener('offline', () => setConnection('Đang ngoại tuyến', 'is-error'));
window.addEventListener('pagehide', finalizeNoteEditSession);
window.addEventListener('pageshow', (event) => {
  if (!event.persisted) return;
  noteEditSessions = new Map();
  editSessionId = createEditSessionId();
  editSessionFinalized = false;
});

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('/service-worker.js').catch(() => {}));
}

if (configured) {
  setConnection('Đang kết nối...');
  enterApp();
} else {
  setConnection('Chưa cấu hình', 'is-error');
  setSaveState('Chưa kết nối');
  elements['new-note-button'].disabled = true;
  elements['empty-create-button'].disabled = true;
  elements['notes-list'].innerHTML = '<p class="list-empty">Điền URL và khóa Supabase trong config.js, rồi tải lại trang để bắt đầu.</p>';
}