import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const config = window.DUO_NOTES_CONFIG ?? {};
const configured = /^https:\/\/.+\.supabase\.co$/.test(config.supabaseUrl ?? '')
  && (config.supabaseAnonKey ?? '').length > 20
  && !config.supabaseAnonKey.includes('YOUR_');
const client = configured ? createClient(config.supabaseUrl, config.supabaseAnonKey) : null;

const elements = Object.fromEntries([
  'connection-label', 'notes-view', 'note-count', 'new-note-button', 'empty-create-button', 'search-input',
  'notes-list', 'editor-breadcrumb', 'save-state', 'delete-note-button', 'empty-state', 'note-editor',
  'editor-date', 'title-input', 'body-input', 'conflict-message', 'load-latest-button', 'keep-mine-button'
].map((id) => [id, document.getElementById(id)]));

let notes = [];
let activeNote = null;
let saveTimer;
let isDirty = false;
let realtimeChannel;
let editRevision = 0;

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

function formatDate(value, includeTime = false) {
  if (!value) return '';
  const date = new Date(value);
  return new Intl.DateTimeFormat('vi-VN', includeTime
    ? { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }
    : { day: 'numeric', month: 'short' }).format(date);
}

function renderNotes() {
  const query = elements['search-input'].value.trim().toLocaleLowerCase('vi');
  const filtered = notes.filter((note) => `${note.title} ${note.body}`.toLocaleLowerCase('vi').includes(query));
  elements['note-count'].textContent = String(notes.length);

  if (filtered.length === 0) {
    elements['notes-list'].innerHTML = `<p class="list-empty">${query ? 'Không tìm thấy ghi chú phù hợp.' : 'Chưa có ghi chú. Nhấn dấu + để bắt đầu.'}</p>`;
    return;
  }

  elements['notes-list'].innerHTML = filtered.map((note) => `
    <button class="note-item${note.id === activeNote?.id ? ' is-active' : ''}" type="button" data-note-id="${escapeHtml(note.id)}">
      <span class="note-item-title">${escapeHtml(note.title || 'Ghi chú chưa có tiêu đề')}</span>
      <span class="note-item-preview">${escapeHtml((note.body || 'Chưa có nội dung').replace(/\s+/g, ' '))}</span>
      <span class="note-item-date">${escapeHtml(formatDate(note.updated_at))}</span>
    </button>`).join('');
}

function renderEditor(note) {
  activeNote = note;
  const hasNote = Boolean(note);
  elements['empty-state'].hidden = hasNote;
  elements['note-editor'].hidden = !hasNote;
  elements['delete-note-button'].hidden = !hasNote;
  elements['editor-breadcrumb'].textContent = note?.title || 'Chưa chọn';
  elements['conflict-message'].hidden = true;
  if (note) {
    elements['title-input'].value = note.title ?? '';
    elements['body-input'].value = note.body ?? '';
    elements['editor-date'].textContent = `Cập nhật ${formatDate(note.updated_at, true)}`;
    isDirty = false;
    setSaveState('Đã đồng bộ');
  }
  renderNotes();
}

async function loadNotes(preferredId = activeNote?.id) {
  if (!client) return;
  const { data, error } = await client.from('notes').select('*').order('updated_at', { ascending: false });
  if (error) throw error;
  notes = data ?? [];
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
    body: elements['body-input'].value,
    updated_at: new Date().toISOString()
  };
  setSaveState('Đang lưu...');

  const { data, error } = await client.from('notes').update(patch).eq('id', noteId).select().single();
  if (error) {
    setSaveState('Chưa lưu được');
    setConnection('Lỗi đồng bộ', 'is-error');
    elements['login-message'].textContent = error.message;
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
  editRevision += 1;
  isDirty = true;
  elements['editor-breadcrumb'].textContent = elements['title-input'].value || 'Chưa có tiêu đề';
  setSaveState('Đang nhập...');
  renderNotes();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNote, 650);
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

async function removeNote() {
  if (!activeNote || !client) return;
  if (!window.confirm('Xóa ghi chú này khỏi cuốn sổ chung?')) return;
  const { error } = await client.from('notes').delete().eq('id', activeNote.id);
  if (error) {
    setSaveState('Chưa xóa được');
    return;
  }
  notes = notes.filter((note) => note.id !== activeNote.id);
  renderEditor(notes[0] ?? null);
}

function subscribeToNotes() {
  if (realtimeChannel) client.removeChannel(realtimeChannel);
  realtimeChannel = client.channel('shared-notes-changes')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'notes' }, async (payload) => {
      if (payload.eventType === 'UPDATE' && payload.new.id === activeNote?.id && isDirty) {
        const sameDraft = payload.new.title === elements['title-input'].value.trim()
          && payload.new.body === elements['body-input'].value;
        if (!sameDraft) {
          elements['conflict-message'].hidden = false;
          return;
        }
      }
      const currentId = activeNote?.id;
      await loadNotes(currentId);
    })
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
elements['title-input'].addEventListener('input', queueSave);
elements['body-input'].addEventListener('input', queueSave);
elements['search-input'].addEventListener('input', renderNotes);

elements['notes-list'].addEventListener('click', async (event) => {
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
  if (event.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
    event.preventDefault();
    elements['search-input'].focus();
  }
});

window.addEventListener('online', () => setConnection('Đang kết nối...', ''));
window.addEventListener('offline', () => setConnection('Đang ngoại tuyến', 'is-error'));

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