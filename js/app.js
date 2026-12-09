const form = document.querySelector('#signal-form');
const capacityForm = document.querySelector('#capacity-form');
const taskInput = document.querySelector('#task-name');
const deadlineInput = document.querySelector('#deadline');
const averageInput = document.querySelector('#average-hours');
const totalInput = document.querySelector('#total-hours');
const progressInput = document.querySelector('#progress-input');
const dashboard = document.querySelector('#dashboard');
const signalResult = document.querySelector('#signal-result');
const notice = document.querySelector('#notice');
const errorSummary = document.querySelector('#error-summary');
const clearButton = document.querySelector('#clear-saved');
const toggleButton = document.querySelector('#timer-toggle');
const undoButton = document.querySelector('#undo-session');
const saveProgressButton = document.querySelector('#save-progress');
const calendarExportButton = document.querySelector('#calendar-export');
const addButton = document.querySelector('#add-task');
const taskList = document.querySelector('#task-list');

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MAX_DAYS = 366;
const MIN_EVIDENCE = 15 * MINUTE;
const STORAGE_KEY = 'deadline-signal:tasks:v3';
const OLD_TASK_KEY = 'deadline-signal:task:v2';
const OLDEST_TASK_KEY = 'deadline-signal:task:v1';
let tasks = [];
let totalHours = null;
let selectedId = null;
let editingId = null;
let task = null;

function element(id) { return document.getElementById(id); }
function daySerial(date) { return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY; }
function localDayStart(date) { return new Date(date.getFullYear(), date.getMonth(), date.getDate()); }
function formatHours(value) { return String(value) + '시간'; }
function formatDuration(ms) {
  if (ms <= 0) return '0분';
  if (ms < MINUTE) return '1분 미만';
  const minutes = Math.floor(ms / MINUTE);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours ? String(hours) + '시간' + (rest ? ' ' + String(rest) + '분' : '') : String(rest) + '분';
}
function formatCountdown(ms) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor(seconds % 86400 / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  const rest = seconds % 60;
  const clock = [hours, minutes, rest].map(value => String(value).padStart(2, '0')).join(':');
  return days ? String(days) + '일 ' + clock : clock;
}
function setError(input, message) {
  const target = element(input.id + '-error');
  input.setAttribute('aria-invalid', message ? 'true' : 'false');
  target.textContent = message;
  target.hidden = !message;
}
function clearErrors() {
  [taskInput, deadlineInput, averageInput, progressInput, totalInput].forEach(input => setError(input, ''));
  errorSummary.hidden = true;
}
function showNotice(message) { notice.textContent = message; notice.hidden = false; }
function showDashboardNotice(message) {
  const target = element('dashboard-notice');
  target.textContent = message;
  target.hidden = false;
}
function validDeadline(value, now, allowPast = false) {
  if (!value) return { error: '마감 날짜와 시각을 입력해 주세요.' };
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return { error: '올바른 마감 날짜와 시각을 입력해 주세요.' };
  if (!allowPast && date <= now) return { error: '마감은 현재보다 늦게 입력해 주세요.' };
  if (!allowPast && daySerial(date) - daySerial(now) >= MAX_DAYS) return { error: '마감은 오늘부터 1년 이내로 입력해 주세요.' };
  return { date };
}
function validHours(value) {
  if (value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 && number <= 24 && Number.isSafeInteger(number * 2) ? number : null;
}
function newId() { return 'task-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9); }
function allocatedHours(exceptId = null) {
  return tasks.reduce((sum, item) => sum + (item.id === exceptId ? 0 : item.averageHours), 0);
}
function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ totalHours, tasks, selectedId }));
    return true;
  } catch {
    showNotice('이 브라우저에 저장할 수 없어요. 새로고침하면 기록이 사라질 수 있습니다.');
    return false;
  }
}
function sessionsUntil(item, now) {
  const sessions = item.sessions.slice();
  if (item.runningStart !== null) sessions.push({ start: item.runningStart, end: now });
  return sessions;
}
function durationInRange(sessions, start, end) {
  return sessions.reduce((sum, session) => {
    const left = Math.max(start, session.start);
    const right = Math.min(end, session.end);
    return sum + Math.max(0, right - left);
  }, 0);
}
function scheduleAll(now) {
  const nowMs = now.getTime();
  const ordered = tasks.slice().sort((a, b) => new Date(a.deadline) - new Date(b.deadline));
  const result = new Map(ordered.map(item => {
    const deadline = new Date(item.deadline);
    return [item.id, { available: 0, days: deadline > now ? daySerial(deadline) - daySerial(now) + 1 : 0, todaySpent: 0 }];
  }));
  const todayStart = localDayStart(now).getTime();
  const todaySpent = new Map();
  let spentAllToday = 0;
  for (const item of ordered) {
    const spent = durationInRange(sessionsUntil(item, nowMs), todayStart, nowMs);
    todaySpent.set(item.id, spent);
    result.get(item.id).todaySpent = spent;
    spentAllToday += spent;
  }
  const lastDeadline = Math.max(0, ...ordered.map(item => new Date(item.deadline).getTime()));
  for (let offset = 0; offset < MAX_DAYS; offset++) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    if (day.getTime() > lastDeadline) break;
    const nextDay = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
    let cursor = Math.max(nowMs, day.getTime());
    let remainingDay = Math.min(
      Math.max(0, (totalHours || 0) * HOUR - (offset === 0 ? spentAllToday : 0)),
      Math.max(0, nextDay.getTime() - cursor)
    );
    for (const item of ordered) {
      if (item.progress === 100 || remainingDay <= 0) continue;
      const deadline = new Date(item.deadline).getTime();
      const assigned = Math.max(0, item.averageHours * HOUR - (offset === 0 ? todaySpent.get(item.id) : 0));
      const amount = Math.min(assigned, remainingDay, Math.max(0, deadline - cursor));
      result.get(item.id).available += amount;
      cursor += amount;
      remainingDay -= amount;
    }
  }
  return result;
}
function signalFor(item, now) {
  const deadline = new Date(item.deadline).getTime();
  const sessions = sessionsUntil(item, now);
  const spent = durationInRange(sessions, 0, now);
  const estimate = scheduleAll(new Date(now)).get(item.id);
  let signal = 'unknown', badge = '', difference = '', projected = '', guidance = '', basis = '';
  if (item.progress === 100) {
    signal = 'green';
    badge = '🟢 진행률 100%';
    guidance = '완료로 표시했습니다. 실제 제출 여부는 직접 확인해 주세요.';
    basis = '사용자가 입력한 진행률을 표시합니다.';
  } else if (now >= deadline) {
    signal = 'red';
    badge = '🔴 마감 지남';
    guidance = '마감 시각이 지났습니다. 진행률과 제출 상태를 확인해 주세요.';
    basis = '현재 기기 시각과 입력한 마감을 비교했습니다.';
  } else if (spent >= MIN_EVIDENCE && item.progress > 0) {
    const remainingWork = spent * (100 - item.progress) / item.progress;
    signal = estimate.available < remainingWork ? 'red' : 5 * estimate.available < 6 * remainingWork ? 'yellow' : 'green';
    badge = { red: '🔴 현재 속도로는 부족', yellow: '🟡 여유가 적음', green: '🟢 현재 속도에 여유' }[signal];
    difference = estimate.available < remainingWork
      ? formatDuration(remainingWork - estimate.available) + ' 부족 예상'
      : formatDuration(estimate.available - remainingWork) + ' 여유 예상';
    projected = '같은 속도라면 추가로 약 ' + formatDuration(remainingWork) + ' 필요';
    guidance = { red: '남은 공부 가능 시간을 늘리거나 작업 범위를 조정해 보세요.', yellow: '가능해 보이지만 일정 변화에 취약해요.', green: '현재 관측 속도를 유지하면 여유가 있어요.' }[signal];
    basis = '기록 ' + formatDuration(spent) + '에 진행률 ' + item.progress + '% → 추가 시간 추정 = 기록 시간 × (100 − 진행률) ÷ 진행률. 기록이 적거나 진행률 판단이 틀리면 크게 달라질 수 있어요.';
  }
  return { signal, badge, difference, projected, guidance, basis, spent, estimate, deadline };
}
function renderTaskList(now) {
  const ordered = tasks.slice().sort((a, b) => new Date(a.deadline) - new Date(b.deadline));
  const ids = ordered.map(item => item.id).join('|');
  if (taskList.dataset.ids !== ids) {
    taskList.replaceChildren();
    ordered.forEach(item => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.taskId = item.id;
      button.addEventListener('click', () => selectTask(item.id));
      taskList.appendChild(button);
    });
    taskList.dataset.ids = ids;
  }
  if (!ordered.length) taskList.textContent = '아직 저장한 과제가 없어요.';
  ordered.forEach((item, index) => {
    const button = taskList.children[index];
    const result = signalFor(item, now);
    const label = item.taskName + (result.signal === 'unknown' ? '' : ' · ' + result.badge) + ' · 진행 ' + item.progress + '% · 마감까지 ' + formatCountdown(Math.max(0, result.deadline - now));
    if (button.textContent !== label) button.textContent = label;
    button.setAttribute('aria-current', item.id === selectedId ? 'true' : 'false');
  });
}
function render() {
  const now = Date.now();
  for (const item of tasks) {
    const deadline = new Date(item.deadline).getTime();
    if (item.runningStart !== null && now >= deadline) {
      if (deadline > item.runningStart) item.sessions.push({ start: item.runningStart, end: deadline });
      item.runningStart = null;
      saveState();
      if (item.id === selectedId) showNotice('마감 시각이 지나 공부 시간 기록을 멈췄어요.');
    }
  }
  const allocated = allocatedHours();
  element('capacity-summary').textContent = totalHours === null
    ? '먼저 하루 전체 공부 가능 시간을 설정하세요.'
    : '전체 ' + formatHours(totalHours) + ' 중 ' + formatHours(allocated) + ' 배정 · ' + formatHours(Math.max(0, totalHours - allocated)) + ' 남음';
  renderTaskList(now);
  task = tasks.find(item => item.id === selectedId) || null;
  clearButton.hidden = !task;
  if (!task) { dashboard.hidden = true; signalResult.hidden = true; return; }
  const result = signalFor(task, now);
  const remaining = Math.max(0, result.deadline - now);
  element('result-heading').textContent = task.taskName;
  element('countdown').textContent = formatCountdown(remaining);
  element('available').textContent = formatDuration(result.estimate.available);
  element('spent').textContent = formatDuration(result.spent);
  element('progress-display').textContent = task.progress + '%';
  element('availability-basis').textContent = '이 과제 배정 ' + formatHours(task.averageHours) + ' × 남은 ' + result.estimate.days + '일. 오늘 이 과제에 쓴 ' + formatDuration(result.estimate.todaySpent) + '과 전체 하루 시간의 남은 몫을 반영했어요.';
  element('urgency').textContent = remaining === 0 ? '마감 시각이 지났어요.' : remaining <= DAY ? '마감까지 24시간 이내예요.' : '마감까지 남은 시간을 실시간으로 보여줘요.';
  element('timer-display').textContent = formatCountdown(task.runningStart === null ? 0 : now - task.runningStart);
  toggleButton.textContent = task.runningStart === null ? '공부 시작' : '공부 종료';
  toggleButton.disabled = task.runningStart === null && (remaining === 0 || task.progress === 100);
  undoButton.hidden = task.runningStart !== null || task.sessions.length === 0;
  dashboard.hidden = false;
  signalResult.className = 'result card ' + result.signal;
  if (result.signal === 'unknown') {
    for (const id of ['signal-badge', 'signal-difference', 'projected-needed', 'signal-guidance', 'signal-basis']) element(id).textContent = '';
    element('signal-badge').hidden = true;
    signalResult.hidden = false;
    return;
  }
  element('signal-badge').hidden = false;
  if (element('signal-badge').textContent !== result.badge) element('signal-badge').textContent = result.badge;
  element('signal-difference').textContent = result.difference;
  element('projected-needed').textContent = result.projected;
  element('signal-guidance').textContent = result.guidance;
  element('signal-basis').textContent = result.basis;
  signalResult.hidden = false;
}
function normalizedTask(value, fallbackId) {
  if (!value || typeof value !== 'object') return null;
  if (typeof value.taskName !== 'string' || !value.taskName.trim() || typeof value.deadline !== 'string') return null;
  if (!Number.isFinite(new Date(value.deadline).getTime()) || validHours(String(value.averageHours)) === null) return null;
  const progress = Number(value.progress);
  if (!Number.isInteger(progress) || progress < 0 || progress > 100) return null;
  const sessions = Array.isArray(value.sessions) ? value.sessions.filter(session =>
    session && Number.isFinite(session.start) && Number.isFinite(session.end) && session.end > session.start
  ) : [];
  const runningStart = Number.isFinite(value.runningStart) && value.runningStart > 0 && value.runningStart <= Date.now() ? value.runningStart : null;
  return { id: typeof value.id === 'string' && value.id ? value.id : fallbackId, taskName: value.taskName.trim(), deadline: value.deadline, averageHours: Number(value.averageHours), progress, sessions, runningStart };
}
function showForm(item) {
  editingId = item ? item.id : null;
  element('calendar-status').hidden = true;
  taskInput.value = item ? item.taskName : '';
  deadlineInput.value = item ? item.deadline : '';
  averageInput.value = item ? String(item.averageHours) : '';
  element('task-heading').textContent = item ? '과제 설정 수정' : '새 과제 추가';
  element('save-task-label').textContent = item ? '설정 저장하기' : '과제 추가하기';
  clearErrors();
}
function selectTask(id) {
  selectedId = id;
  task = tasks.find(item => item.id === id) || null;
  showForm(task);
  if (task) progressInput.value = String(task.progress);
  saveState();
  render();
  if (task) showDashboardNotice('선택한 과제의 최신 상황을 보여드려요.');
}
function restore() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch { /* Invalid saved data. */ }
  if (saved && typeof saved === 'object' && Array.isArray(saved.tasks)) {
    totalHours = validHours(String(saved.totalHours));
    tasks = saved.tasks.map((item, index) => normalizedTask(item, 'saved-' + index)).filter(Boolean);
    selectedId = tasks.some(item => item.id === saved.selectedId) ? saved.selectedId : (tasks[0]?.id || null);
  } else {
    let old = null;
    try { old = JSON.parse(localStorage.getItem(OLD_TASK_KEY)); } catch { /* Invalid saved data. */ }
    let migrated = normalizedTask(old, 'legacy-task');
    if (!migrated) {
      try { old = JSON.parse(localStorage.getItem(OLDEST_TASK_KEY)); } catch { /* Invalid old data. */ }
      if (old && typeof old.taskName === 'string' && typeof old.deadline === 'string' && typeof old.averageHours === 'string') {
        migrated = normalizedTask({ taskName: old.taskName, deadline: old.deadline, averageHours: old.averageHours, progress: 0, sessions: [], runningStart: null }, 'legacy-task');
      }
    }
    if (migrated) {
      tasks = [migrated];
      totalHours = migrated.averageHours;
      selectedId = migrated.id;
      saveState();
      showNotice('이전 과제와 기록을 가져왔어요. 전체 하루 시간은 기존 과제 배정 시간으로 시작합니다.');
    }
  }
  totalInput.value = totalHours === null ? '' : String(totalHours);
  task = tasks.find(item => item.id === selectedId) || null;
  showForm(task);
  if (task) {
    progressInput.value = String(task.progress);
    showDashboardNotice('저장된 과제를 불러왔어요. 남은 시간은 현재 시각으로 다시 계산했습니다.');
  }
  render();
}
capacityForm.addEventListener('submit', event => {
  event.preventDefault();
  const value = validHours(totalInput.value);
  if (value === null) { setError(totalInput, '전체 시간은 0~24시간에서 30분 단위로 입력해 주세요.'); totalInput.focus(); return; }
  if (allocatedHours() > value) { setError(totalInput, '과제별 배정 합계 ' + formatHours(allocatedHours()) + '보다 적어요. 먼저 배정 시간을 줄여 주세요.'); totalInput.focus(); return; }
  setError(totalInput, '');
  totalHours = value;
  saveState();
  showNotice('하루 전체 공부 가능 시간을 저장했어요.');
  render();
});
totalInput.addEventListener('input', () => setError(totalInput, ''));
form.addEventListener('input', event => {
  if (event.target instanceof HTMLInputElement) {
    setError(event.target, '');
    errorSummary.hidden = true;
    element('dashboard-notice').hidden = true;
  }
});
form.addEventListener('submit', event => {
  event.preventDefault();
  clearErrors();
  if (totalHours === null) {
    setError(totalInput, '먼저 하루 전체 공부 가능 시간을 저장해 주세요.');
    totalInput.focus();
    return;
  }
  const now = new Date();
  const name = taskInput.value.trim();
  const status = validDeadline(deadlineInput.value, now);
  const average = validHours(averageInput.value);
  let first = null;
  function fail(input, message) { setError(input, message); if (!first) first = input; }
  if (!name) fail(taskInput, '과제명을 입력해 주세요.');
  if (status.error) fail(deadlineInput, status.error);
  if (average === null) fail(averageInput, '0~24시간을 30분 단위로 입력해 주세요.');
  if (average !== null && allocatedHours(editingId) + average > totalHours) fail(averageInput, '배정 합계가 전체 ' + formatHours(totalHours) + '을 넘어요. 다른 과제 배정을 줄이거나 전체 시간을 늘려 주세요.');
  if (tasks.some(item => item.id !== editingId && item.taskName.toLowerCase() === name.toLowerCase())) fail(taskInput, '같은 이름의 과제가 이미 있어요.');
  if (first) {
    errorSummary.textContent = '입력을 확인해 주세요. 오류가 있는 항목으로 이동합니다.';
    errorSummary.hidden = false;
    first.focus();
    return;
  }
  const existing = tasks.find(item => item.id === editingId);
  if (existing) {
    existing.taskName = name;
    existing.deadline = deadlineInput.value;
    existing.averageHours = average;
    selectedId = existing.id;
  } else {
    const added = { id: newId(), taskName: name, deadline: deadlineInput.value, averageHours: average, progress: 0, sessions: [], runningStart: null };
    tasks.push(added);
    selectedId = added.id;
    editingId = added.id;
  }
  task = tasks.find(item => item.id === selectedId);
  showForm(task);
  progressInput.value = String(task.progress);
  const saved = saveState();
  notice.hidden = true;
  render();
  showDashboardNotice(saved ? '과제 설정을 저장하고 현재 상황을 다시 계산했어요.' : '현재 상황을 계산했지만 이 브라우저에 저장하지 못했어요.');
  dashboard.scrollIntoView({ behavior: 'smooth', block: 'start' });
});
addButton.addEventListener('click', () => {
  showForm(null);
  showNotice('새 과제 정보를 입력해 주세요. 기존 과제와 기록은 그대로 남아 있습니다.');
  form.scrollIntoView({ behavior: 'smooth', block: 'start' });
});
toggleButton.addEventListener('click', () => {
  if (!task) return;
  const now = Date.now();
  if (task.runningStart === null) {
    const other = tasks.find(item => item.id !== task.id && item.runningStart !== null);
    if (other) { showDashboardNotice(other.taskName + '의 공부 시간이 기록 중이에요. 먼저 그 과제에서 공부 종료를 눌러 주세요.'); return; }
    if (now >= new Date(task.deadline).getTime() || task.progress === 100) return;
    task.runningStart = now;
  } else {
    const end = Math.min(now, new Date(task.deadline).getTime());
    if (end > task.runningStart) task.sessions.push({ start: task.runningStart, end });
    task.runningStart = null;
  }
  saveState();
  render();
  showDashboardNotice(task.runningStart === null ? '공부 시간을 저장했어요. 진행률도 갱신해 주세요.' : '공부 시간 기록을 시작했어요. 끝나면 공부 종료를 누르세요.');
});
undoButton.addEventListener('click', () => {
  if (!task || task.runningStart !== null || !task.sessions.length) return;
  task.sessions.pop();
  saveState();
  render();
  showDashboardNotice('마지막 공부 기록을 취소했어요.');
});
saveProgressButton.addEventListener('click', () => {
  if (!task) return;
  const progress = Number(progressInput.value);
  if (progressInput.value === '' || !Number.isInteger(progress) || progress < 0 || progress > 100) {
    setError(progressInput, '진행률은 0~100 사이의 정수로 입력해 주세요.');
    progressInput.focus();
    return;
  }
  setError(progressInput, '');
  task.progress = progress;
  saveState();
  render();
  showDashboardNotice('진행률 ' + progress + '%를 저장했어요.' + (signalFor(task, Date.now()).signal === 'unknown' ? '' : ' 신호를 갱신했어요.'));
});
calendarExportButton.addEventListener('click', () => {
  const status = element('calendar-status');
  if (!task || new Date(task.deadline) <= new Date()) {
    status.textContent = '미래 마감이 있는 과제를 선택해 주세요.';
    status.hidden = false;
    return;
  }
  try {
    const content = window.deadlineSignalCalendar.createCalendarInvite(task);
    const url = URL.createObjectURL(new Blob([content], { type: 'text/calendar;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'deadline-signal-' + task.deadline.replace(/[^0-9]/g, '') + '.ics';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    status.textContent = '일정 파일을 만들었어요. 아이폰에서 캘린더에 직접 추가하고 알림 시각을 확인해 주세요.';
  } catch {
    status.textContent = '일정 파일을 만들지 못했어요. 마감 시각을 확인하고 다시 시도해 주세요.';
  }
  status.hidden = false;
});
progressInput.addEventListener('input', () => setError(progressInput, ''));
clearButton.addEventListener('click', () => {
  if (!task || !window.confirm(task.taskName + '과 모든 공부 기록을 삭제할까요?')) return;
  tasks = tasks.filter(item => item.id !== task.id);
  selectedId = tasks[0]?.id || null;
  task = tasks.find(item => item.id === selectedId) || null;
  showForm(task);
  progressInput.value = task ? String(task.progress) : '0';
  saveState();
  render();
  showNotice('선택한 과제와 기록을 삭제했어요.');
});
restore();
setInterval(render, 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });
window.deadlineSignalReady = true;
