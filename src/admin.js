import { readAdminAttempts, readAdminStudents, readOwnAttempts, requireActiveSession } from './auth-client.js?v=2';
import { isAuthConfigured } from './auth-config.js';
import { readRankedStudents } from './admin-ranking.js';

const $ = (id) => document.getElementById(id);
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Shanghai',
});
const modes = { practice: '专题练习', mistakes: '错题练习', test: '综合测试' };
const pageSize = 25;
const rosterBody = $('admin-students');
const detailBody = $('admin-attempts');
const modeSelect = $('admin-mode');
const searchInput = $('admin-query');
const retry = $('admin-retry');
const ownHistory = $('admin-own-history');
const viewRanking = $('view-ranking');
const viewRoster = $('view-roster');
let session;
let currentUser;
let selected;
let search = '';
let showRanking = true;
let rankedStudents;
let rosterPage = 0;
let detailPage = 0;
let detailVersion = 0;

function dateLabel(value) {
  return value ? dateFormat.format(new Date(value)) : '—';
}

function rowOf(...values) {
  const row = document.createElement('tr');
  for (const value of values) {
    const cell = document.createElement('td');
    if (value instanceof HTMLElement) cell.append(value);
    else cell.textContent = value;
    row.append(cell);
  }
  return row;
}

function showPage(prefix, body, index, total) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  body.closest('.admin-table-wrap').hidden = total === 0;
  const prev = $(prefix + '-prev');
  prev.closest('nav').hidden = pages <= 1;
  prev.disabled = index === 0;
  $(prefix + '-next').disabled = index + 1 >= pages;
  $(prefix + '-page').textContent = `第 ${index + 1} / ${pages} 页`;
}

function hideDetail() {
  detailVersion++;
  selected = undefined;
  detailBody.replaceChildren();
  $('admin-detail').hidden = true;
}

function showError(error) {
  $('admin-content').hidden = true;
  if (ownHistory) ownHistory.hidden = true;
  rosterBody.replaceChildren();
  hideDetail();
  const denied = error.status === 401 || error.status === 403;
  const unavailable = error.code === 'PGRST202';
  $('admin-status').textContent = denied
    ? '当前账号没有管理员权限，或登录已过期。请使用获授权的账号重新登录。'
    : unavailable ? '管理员后台尚未启用。' : '暂时无法读取答题记录，请稍后重试。';
  retry.hidden = denied;
}

function openDetail(student) {
  selected = student;
  modeSelect.value = 'all';
  $('detail-title').textContent = student.user_id === currentUser.id ? '我的答题记录' : '答题明细';
  $('detail-student').textContent = [student.full_name, student.student_id].filter(Boolean).join(' · ');
  $('admin-detail').hidden = false;
  $('detail-title').focus();
  void loadDetail(0);
}

async function loadRoster(index = 0) {
  const form = $('admin-search');
  const controls = [...form.elements, viewRanking, viewRoster, $('roster-prev'), $('roster-next')];
  if (searchInput.disabled) return;
  controls.forEach((control) => { control.disabled = true; });
  $('roster-status').textContent = showRanking ? '正在加载成绩排名…' : '正在加载学生名单…';
  retry.hidden = true;
  try {
    let students;
    let total;
    if (showRanking) {
      rankedStudents ??= await readRankedStudents((page) => readAdminStudents(session, '', page), pageSize);
      const query = search.toLowerCase();
      const matches = rankedStudents.filter((student) => student.student_id.toLowerCase().includes(query)
        || (student.full_name || '').toLowerCase().includes(query));
      total = matches.length;
      students = matches.slice(index * pageSize, (index + 1) * pageSize);
    } else {
      ({ students, total } = await readAdminStudents(session, search, index));
    }
    if (!students.length && total && index > 0) {
      controls.forEach((control) => { control.disabled = false; });
      return loadRoster(Math.ceil(total / pageSize) - 1);
    }
    rosterBody.replaceChildren(...students.map((student) => {
      const button = document.createElement('button');
      button.className = 'button button-quiet';
      button.type = 'button';
      button.textContent = '查看';
      button.setAttribute('aria-label', `查看 ${student.full_name || ''} ${student.student_id} 的答题记录`);
      button.addEventListener('click', () => openDetail(student));
      const rank = showRanking ? [student.rank] : [];
      return rowOf(...rank, student.full_name || '—', student.student_id, student.attempts, student.test_attempts,
        student.latest_test_score ?? '—', dateLabel(student.last_completed_at), button);
    }));
    rosterPage = index;
    $('admin-status').hidden = true;
    $('admin-content').hidden = false;
    if (ownHistory) ownHistory.hidden = false;
    $('roster-rank').hidden = !showRanking;
    if (showRanking) $('roster-score').setAttribute('aria-sort', 'descending');
    else $('roster-score').removeAttribute('aria-sort');
    viewRanking.setAttribute('aria-pressed', String(showRanking));
    viewRoster.setAttribute('aria-pressed', String(!showRanking));
    $('roster-status').textContent = total ? `共 ${total} 名学生` : showRanking ? '没有符合条件的综合测试成绩。' : '没有符合条件的学生。';
    showPage('roster', rosterBody, index, total);
  } catch (error) {
    $('admin-status').hidden = false;
    showError(error);
  } finally {
    searchInput.disabled = false;
    form.querySelector('button').disabled = false;
    viewRanking.disabled = false;
    viewRoster.disabled = false;
  }
}

async function loadDetail(index) {
  if (!selected) return;
  const version = ++detailVersion;
  const student = selected;
  const mode = modeSelect.value;
  detailBody.replaceChildren();
  showPage('detail', detailBody, 0, 0);
  $('detail-status').textContent = '正在加载答题记录…';
  try {
    const { attempts, total } = student.user_id === currentUser.id
      ? await readOwnAttempts(session, mode, index, pageSize)
      : await readAdminAttempts(session, student.user_id, mode, index);
    if (version !== detailVersion) return;
    if (!attempts.length && total && index > 0) return loadDetail(Math.ceil(total / pageSize) - 1);
    detailBody.replaceChildren(...attempts.map((attempt) => rowOf(dateLabel(attempt.completed_at),
      modes[attempt.mode] || '—', attempt.topic, `${attempt.score} / ${attempt.total}`,
      `${attempt.correct_count} / ${attempt.question_count}`)));
    detailPage = index;
    $('detail-status').textContent = total ? `共 ${total} 条记录` : '暂无符合条件的记录。';
    showPage('detail', detailBody, index, total);
  } catch (error) {
    if (version !== detailVersion) return;
    if (error.status === 401 || error.status === 403) {
      $('admin-status').hidden = false;
      showError(error);
    } else {
      $('detail-status').textContent = '暂时无法加载，请重新打开这份记录。';
    }
  }
}

async function start() {
  rankedStudents = undefined;
  retry.hidden = true;
  $('admin-status').textContent = '正在验证管理员权限…';
  if (!isAuthConfigured) {
    $('admin-status').textContent = '登录服务尚未配置。';
    return;
  }
  const active = await requireActiveSession();
  if (active.redirected || active.unavailable) return;
  session = active.session;
  currentUser = active.user;
  if (!session) {
    $('admin-status').textContent = '登录服务尚未启用。';
    return;
  }
  await loadRoster();
}

retry.addEventListener('click', start);
ownHistory?.addEventListener('click', () => {
  openDetail({
    user_id: currentUser.id,
    full_name: currentUser.user_metadata?.full_name || currentUser.user_metadata?.name,
    student_id: currentUser.email?.split('@')[0],
  });
});
$('admin-search').addEventListener('submit', (event) => {
  event.preventDefault();
  search = searchInput.value.trim();
  hideDetail();
  void loadRoster();
});
for (const button of [viewRanking, viewRoster]) {
  button.addEventListener('click', () => {
    const nextView = button === viewRanking;
    if (nextView === showRanking) return;
    showRanking = nextView;
    rankedStudents = undefined;
    hideDetail();
    void loadRoster();
  });
}
$('roster-prev').addEventListener('click', () => { void loadRoster(rosterPage - 1); });
$('roster-next').addEventListener('click', () => { void loadRoster(rosterPage + 1); });
$('detail-prev').addEventListener('click', () => { void loadDetail(detailPage - 1); });
$('detail-next').addEventListener('click', () => { void loadDetail(detailPage + 1); });
modeSelect.addEventListener('change', () => { void loadDetail(0); });

await start();
