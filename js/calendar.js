(function () {
  'use strict';

  const HOUR = 60 * 60 * 1000;
  const DAY = 24 * HOUR;
  const encoder = new TextEncoder();

  function utcStamp(date) {
    return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  }

  function escapeText(value) {
    return value.replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,');
  }

  function foldLine(line) {
    const parts = [];
    let part = '';
    let bytes = 0;
    for (const character of line) {
      const size = encoder.encode(character).length;
      if (bytes + size > 75) {
        parts.push(part);
        part = ' ';
        bytes = 1;
      }
      part += character;
      bytes += size;
    }
    parts.push(part);
    return parts.join('\r\n');
  }

  function createCalendarInvite(item, now = new Date()) {
    const deadline = new Date(item.deadline);
    if (!item.taskName || !Number.isFinite(deadline.getTime()) || deadline <= now) {
      throw new Error('미래 마감이 있는 과제를 선택해 주세요.');
    }
    const title = escapeText('과제 마감: ' + item.taskName.trim());
    const stableId = String(item.id || 'task').replace(/[^A-Za-z0-9-]/g, '') || 'task';
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Deadline Signal//Calendar Reminder//KO',
      'CALSCALE:GREGORIAN',
      'BEGIN:VEVENT',
      'UID:' + stableId + '@deadline-signal.local',
      'DTSTAMP:' + utcStamp(now),
      'DTSTART:' + utcStamp(deadline),
      'DTEND:' + utcStamp(new Date(deadline.getTime() + 60000)),
      'SUMMARY:' + title,
      'DESCRIPTION:' + escapeText('과제 신호등에서 내보낸 마감 일정입니다. 과제 설정을 바꾸면 캘린더 일정도 직접 수정하세요.'),
      'TRANSP:TRANSPARENT'
    ];
    for (const [offset, trigger, label] of [
      [DAY, '-P1D', '마감 24시간 전'],
      [HOUR, '-PT1H', '마감 1시간 전'],
      [0, 'PT0S', '마감 시각']
    ]) {
      if (deadline.getTime() - offset <= now.getTime()) continue;
      lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + label + ' - ' + title, 'TRIGGER:' + trigger, 'END:VALARM');
    }
    lines.push('END:VEVENT', 'END:VCALENDAR');
    return lines.map(foldLine).join('\r\n') + '\r\n';
  }

  window.deadlineSignalCalendar = { createCalendarInvite };
})();
