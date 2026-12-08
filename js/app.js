const form = document.querySelector('#signal-form');
const taskInput = document.querySelector('#task-name');
const deadlineInput = document.querySelector('#deadline');
const averageInput = document.querySelector('#average-hours');
const progressInput = document.querySelector('#progress-input');
const dashboard = document.querySelector('#dashboard');
const signalResult = document.querySelector('#signal-result');
const notice = document.querySelector('#notice');
const errorSummary = document.querySelector('#error-summary');
const clearButton = document.querySelector('#clear-saved');
const toggleButton = document.querySelector('#timer-toggle');
const undoButton = document.querySelector('#undo-session');
const saveProgressButton = document.querySelector('#save-progress');

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MAX_DAYS = 366;
const MIN_EVIDENCE = 15 * MINUTE;
const STORAGE_KEY = 'deadline-signal:task:v2';
const OLD_STORAGE_KEY = 'deadline-signal:task:v1';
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
  [taskInput, deadlineInput, averageInput, progressInput].forEach(input => setError(input, ''));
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
function validAverage(value) {
  if (value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 && number <= 24 && Number.isSafeInteger(number * 2) ? number : null;
}
function writeTask() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(task));
    clearButton.hidden = false;
    return true;
  } catch {
    showNotice('이 브라우저에 저장할 수 없어요. 새로고침하면 기록이 사라질 수 있습니다.');
    return false;
  }
}
function sessionsUntil(now) {
  const sessions = task.sessions.slice();
  if (task.runningStart !== null) sessions.push({ start: task.runningStart, end: now });
  return sessions;
}
function durationInRange(sessions, start, end) {
  return sessions.reduce((sum, session) => {
    const left = Math.max(start, session.start);
    const right = Math.min(end, session.end);
    return sum + Math.max(0, right - left);
  }, 0);
}
function estimateAvailable(now, deadline, averageHours, sessions) {
  if (now >= deadline) return { available: 0, days: 0, todaySpent: 0 };
  const averageMs = averageHours * HOUR;
  const todayStart = localDayStart(now).getTime();
  const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  const todaySpent = durationInRange(sessions, todayStart, Math.min(now, todayEnd));
  let available = 0;
  let days = 0;
  for (let offset = 0; offset < MAX_DAYS; offset++) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    if (daySerial(day) > daySerial(deadline)) break;
    const start = Math.max(day.getTime(), now.getTime());
    const end = Math.min(new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getTime(), deadline.getTime());
    const budget = offset === 0 ? Math.max(0, averageMs - todaySpent) : averageMs;
    available += Math.min(budget, Math.max(0, end - start));
    days++;
  }
  return { available, days, todaySpent };
}
function updateSignal(now, available, totalSpent, deadline) {
  const progress = task.progress;
  let signal = 'unknown';
  let badge = '⚪ 판단 자료 부족';
  let difference = '';
  let projected = '';
  let guidance = '';
  let basis = '';
  if (progress === 100) {
    signal = 'green';
    badge = '🟢 진행률 100%';
    guidance = '완료로 표시했습니다. 실제 제출 여부는 직접 확인해 주세요.';
    basis = '사용자가 입력한 진행률을 표시합니다.';
  } else if (now >= deadline) {
    signal = 'red';
    badge = '🔴 마감 지남';
    guidance = '마감 시각이 지났습니다. 진행률과 제출 상태를 확인해 주세요.';
    basis = '현재 기기 시각과 입력한 마감을 비교했습니다.';
  } else if (totalSpent < MIN_EVIDENCE || progress <= 0) {
    guidance = '15분 이상 공부를 기록하고 진행률을 갱신하면 현재 속도를 추정할 수 있어요.';
    basis = '공부 시간 또는 진행률이 부족해 완료 가능성을 아직 판단하지 않습니다.';
  } else {
    const remainingWork = totalSpent * (100 - progress) / progress;
    signal = available < remainingWork ? 'red' : 5 * available < 6 * remainingWork ? 'yellow' : 'green';
    badge = { red: '🔴 현재 속도로는 부족', yellow: '🟡 여유가 적음', green: '🟢 현재 속도에 여유' }[signal];
    difference = available < remainingWork
      ? formatDuration(remainingWork - available) + ' 부족 예상'
      : formatDuration(available - remainingWork) + ' 여유 예상';
    projected = '같은 속도라면 추가로 약 ' + formatDuration(remainingWork) + ' 필요';
    guidance = { red: '남은 공부 가능 시간을 늘리거나 작업 범위를 조정해 보세요.', yellow: '가능해 보이지만 일정 변화에 취약해요.', green: '현재 관측 속도를 유지하면 여유가 있어요.' }[signal];
    basis = '기록 ' + formatDuration(totalSpent) + '에 진행률 ' + progress + '% → 추가 시간 추정 = 기록 시간 × (100 − 진행률) ÷ 진행률. 기록이 적거나 진행률 판단이 틀리면 크게 달라질 수 있어요.';
  }
  signalResult.className = 'result card ' + signal;
  if (element('signal-badge').textContent !== badge) element('signal-badge').textContent = badge;
  element('signal-difference').textContent = difference;
  element('projected-needed').textContent = projected;
  element('signal-guidance').textContent = guidance;
  element('signal-basis').textContent = basis;
  signalResult.hidden = false;
}
function render() {
  if (!task) return;
  const now = Date.now();
  const deadline = new Date(task.deadline).getTime();
  if (task.runningStart !== null && now >= deadline) {
    if (deadline > task.runningStart) task.sessions.push({ start: task.runningStart, end: deadline });
    task.runningStart = null;
    writeTask();
    showNotice('마감 시각이 지나 공부 시간 기록을 멈췄어요.');
  }
  const sessions = sessionsUntil(now);
  const totalSpent = durationInRange(sessions, 0, now);
  const estimate = estimateAvailable(new Date(now), new Date(deadline), task.averageHours, sessions);
  const remaining = Math.max(0, deadline - now);
  element('result-heading').textContent = task.taskName;
  element('countdown').textContent = formatCountdown(remaining);
  element('available').textContent = formatDuration(estimate.available);
  element('spent').textContent = formatDuration(totalSpent);
  element('progress-display').textContent = task.progress + '%';
  element('availability-basis').textContent = '하루 평균 ' + formatHours(task.averageHours) + ' × 남은 ' + estimate.days + '일. 오늘 기록한 ' + formatDuration(estimate.todaySpent) + '은 오늘 몫에서 제외했어요.';
  element('urgency').textContent = remaining === 0 ? '마감 시각이 지났어요.' : remaining <= DAY ? '마감까지 24시간 이내예요.' : '마감까지 남은 시간을 실시간으로 보여줘요.';
  element('timer-display').textContent = formatCountdown(task.runningStart === null ? 0 : now - task.runningStart);
  toggleButton.textContent = task.runningStart === null ? '공부 시작' : '공부 종료';
  toggleButton.disabled = task.runningStart === null && (remaining === 0 || task.progress === 100);
  undoButton.hidden = task.runningStart !== null || task.sessions.length === 0;
  dashboard.hidden = false;
  updateSignal(now, estimate.available, totalSpent, deadline);
}
function normalizedTask(value) {
  if (!value || typeof value !== 'object') return null;
  if (typeof value.taskName !== 'string' || !value.taskName.trim() || typeof value.deadline !== 'string') return null;
  if (!Number.isFinite(new Date(value.deadline).getTime()) || validAverage(String(value.averageHours)) === null) return null;
  const progress = Number(value.progress);
  if (!Number.isInteger(progress) || progress < 0 || progress > 100) return null;
  const sessions = Array.isArray(value.sessions) ? value.sessions.filter(session =>
    session && Number.isFinite(session.start) && Number.isFinite(session.end) && session.end > session.start
  ) : [];
  const runningStart = Number.isFinite(value.runningStart) && value.runningStart > 0 && value.runningStart <= Date.now() ? value.runningStart : null;
  return { taskName: value.taskName.trim(), deadline: value.deadline, averageHours: Number(value.averageHours), progress, sessions, runningStart };
}
function restore() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch { /* Invalid saved data. */ }
  task = normalizedTask(saved);
  if (!task) {
    let old = null;
    try { old = JSON.parse(localStorage.getItem(OLD_STORAGE_KEY)); } catch { /* Invalid old data. */ }
    if (old && typeof old.taskName === 'string' && typeof old.deadline === 'string' && typeof old.averageHours === 'string') {
      task = normalizedTask({ taskName: old.taskName, deadline: old.deadline, averageHours: old.averageHours, progress: 0, sessions: [], runningStart: null });
      if (task) { writeTask(); showNotice('이전 과제 설정을 가져왔어요. 예전의 필요 시간 값은 사용하지 않습니다.'); }
    }
  }
  if (!task) return;
  taskInput.value = task.taskName;
  deadlineInput.value = task.deadline;
  averageInput.value = String(task.averageHours);
  progressInput.value = String(task.progress);
  clearButton.hidden = false;
  render();
  showDashboardNotice('저장된 과제를 불러왔어요. 남은 시간은 현재 시각으로 다시 계산했습니다.');
}
form.addEventListener('input', event => {
  if (event.target instanceof HTMLInputElement) {
    setError(event.target, '');
    errorSummary.hidden = true;
    if (task) {
      element('dashboard-notice').hidden = true;
      showNotice('설정을 바꿨다면 과제 확인하기를 눌러 반영해 주세요.');
    }
  }
});
form.addEventListener('submit', event => {
  event.preventDefault();
  clearErrors();
  const now = new Date();
  const name = taskInput.value.trim();
  const status = validDeadline(deadlineInput.value, now);
  const average = validAverage(averageInput.value);
  let first = null;
  function fail(input, message) { setError(input, message); if (!first) first = input; }
  if (!name) fail(taskInput, '과제명을 입력해 주세요.');
  if (status.error) fail(deadlineInput, status.error);
  if (average === null) fail(averageInput, '0~24시간을 30분 단위로 입력해 주세요.');
  if (first) {
    errorSummary.textContent = '입력을 확인해 주세요. 오류가 있는 항목으로 이동합니다.';
    errorSummary.hidden = false;
    first.focus();
    return;
  }
  if (task && task.taskName !== name && (task.sessions.length || task.progress > 0) && !window.confirm('다른 과제로 바꾸면 이전 공부 기록과 진행률이 지워집니다. 계속할까요?')) return;
  const preserve = task && task.taskName === name;
  task = { taskName: name, deadline: deadlineInput.value, averageHours: average, progress: preserve ? task.progress : 0, sessions: preserve ? task.sessions : [], runningStart: preserve ? task.runningStart : null };
  progressInput.value = String(task.progress);
  const saved = writeTask();
  notice.hidden = true;
  render();
  showDashboardNotice(saved ? '과제 설정을 저장하고 현재 상황을 다시 계산했어요.' : '현재 상황을 계산했지만 이 브라우저에 저장하지 못했어요.');
  dashboard.scrollIntoView({ behavior: 'smooth', block: 'start' });
});
toggleButton.addEventListener('click', () => {
  if (!task) return;
  const now = Date.now();
  if (task.runningStart === null) {
    if (now >= new Date(task.deadline).getTime() || task.progress === 100) return;
    task.runningStart = now;
    showNotice('공부 시간을 기록하고 있어요. 끝나면 공부 종료를 누르세요.');
  } else {
    const end = Math.min(now, new Date(task.deadline).getTime());
    if (end > task.runningStart) task.sessions.push({ start: task.runningStart, end });
    task.runningStart = null;
    showNotice('공부 시간을 저장했어요. 진행률도 갱신해 주세요.');
  }
  writeTask();
  render();
  showDashboardNotice(task.runningStart === null ? '공부 시간을 저장했어요. 진행률도 갱신해 주세요.' : '공부 시간 기록을 시작했어요. 끝나면 공부 종료를 누르세요.');
});
undoButton.addEventListener('click', () => {
  if (!task || task.runningStart !== null || !task.sessions.length) return;
  task.sessions.pop();
  writeTask();
  showNotice('마지막 공부 기록을 취소했어요.');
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
  writeTask();
  showNotice('진행률을 저장했어요.');
  render();
  showDashboardNotice('진행률 ' + progress + '%를 저장하고 신호를 다시 계산했어요.');
});
progressInput.addEventListener('input', () => setError(progressInput, ''));
clearButton.addEventListener('click', () => {
  if (!window.confirm('저장된 과제와 모든 공부 기록을 지울까요?')) return;
  try { localStorage.removeItem(STORAGE_KEY); localStorage.removeItem(OLD_STORAGE_KEY); } catch { /* Storage may be unavailable. */ }
  task = null;
  form.reset();
  progressInput.value = '0';
  clearErrors();
  dashboard.hidden = true;
  signalResult.hidden = true;
  element('dashboard-notice').hidden = true;
  clearButton.hidden = true;
  showNotice('저장된 과제와 기록을 지웠어요.');
});
restore();
setInterval(render, 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });
window.deadlineSignalReady = true;
