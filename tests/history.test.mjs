// node --test tests/
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../history.mjs');

/** A home folder with made-up chats in it, laid out as the app and Claude Code lay theirs out. */
function home() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tracker-'));
  const desk = path.join(dir, 'Library/Application Support/Claude/claude-code-sessions/a/b');
  const projects = path.join(dir, '.claude/projects/-w');
  fs.mkdirSync(desk, { recursive: true });
  fs.mkdirSync(projects, { recursive: true });
  const file = (id) => path.join(projects, `${id}.jsonl`);
  return {
    file,
    chat: (id, createdAt) =>
      fs.writeFileSync(path.join(desk, `local_${id}.json`), JSON.stringify({ cliSessionId: id, cwd: '/w', createdAt })),
    record: (id, more) => {
      const f = path.join(desk, `local_${id}.json`);
      fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), ...more }));
    },
    write: (id, lines) => fs.writeFileSync(file(id), lines.map((l) => `${JSON.stringify(l)}\n`).join('')),
    add: (id, text) => fs.appendFileSync(file(id), text),
    pages: () => JSON.parse(fs.readFileSync(path.join(dir, 'data/pages.json'), 'utf8')),
    forget: (id) => {
      const f = path.join(dir, 'data/history.state.json');
      const state = JSON.parse(fs.readFileSync(f, 'utf8'));
      const kept = state.chats[`local_${id}`].files[id];
      delete kept.v;
      delete kept.pages;
      fs.writeFileSync(f, JSON.stringify(state));
    },
    run: (...ids) => {
      const chats = ids.map((id) => ({ id: `local_${id}`, title: id, group: '', archived: false }));
      execFileSync(process.execPath, [SCRIPT], {
        input: JSON.stringify({ chats }),
        env: { ...process.env, TRACKER_HOME: dir, TRACKER_DATA: path.join(dir, 'data') },
      });
      return JSON.parse(fs.readFileSync(path.join(dir, 'data/history.json'), 'utf8')).days;
    },
  };
}

const at = (daysAgo, hour, minute = 0) => {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
};
const asks = (when, text) => ({ type: 'user', timestamp: when, message: { content: [{ type: 'text', text }] } });
const says = (when, text, stop_reason = 'end_turn') => ({ type: 'assistant', timestamp: when, message: { stop_reason, content: [{ type: 'text', text }] } });
const calls = (when, id, name, input) => ({ type: 'assistant', timestamp: when, message: { stop_reason: 'tool_use', content: [{ type: 'tool_use', id, name, input }] } });
const wraps = (when, id, recap) => calls(when, id, 'mcp__ccd_turn__wrap_up', { recap });
const answers = (when, id, content) => ({ type: 'user', timestamp: when, message: { content: [{ type: 'tool_result', tool_use_id: id, content }] } });

const didOf = (day) => day.chats.map((c) => [c.title, c.entries.map((e) => e.did)]);

test('work lands on its day, by wrap-up or by the closing message', () => {
  const h = home();
  h.chat('one', 1);
  h.write('one', [
    asks(at(2, 10), '<system-reminder>note</system-reminder>Fix the filters'),
    says(at(2, 10, 1), 'Looking.', 'tool_use'),
    wraps(at(2, 10, 5), 'w1', 'The filters are fixed.'),
    says(at(2, 10, 6), 'All done, see above.'),
    asks(at(1, 9), 'What is a radar?'),
    says(at(1, 9, 1), 'A saved search.'),
    // Stopped halfway: nothing to report.
    asks(at(1, 10), 'Rename it'),
    says(at(1, 10, 1), 'Starting.', 'tool_use'),
    asks(at(1, 11), '[Artifact comment sent to Claude]\nArtifact: x\n=== BEGIN ARTIFACT COMMENT ab12 ===\n> Make it\n> bigger\n=== END ARTIFACT COMMENT ab12 ===\nmore'),
    wraps(at(1, 11, 2), 'w2', 'The title is bigger.'),
  ]);
  const days = h.run('one');
  assert.equal(days.length, 2);
  assert.deepEqual(didOf(days[0]), [['one', ['A saved search.', 'The title is bigger.']]]);
  assert.deepEqual(days[0].chats[0].entries.map((e) => [e.asked, e.said ?? false]), [['What is a radar?', true], ['Make it\nbigger', false]]);
  assert.deepEqual(didOf(days[1]), [['one', ['The filters are fixed.']]]);
  assert.equal(days[1].chats[0].entries[0].asked, 'Fix the filters');
});

test('a second run reads on from where the first stopped, also inside a line', () => {
  const h = home();
  h.chat('one', 1);
  h.write('one', [asks(at(1, 9), 'Первая задача'), wraps(at(1, 9, 1), 'w1', 'Первая готова.'), asks(at(1, 10), 'Вторая')]);
  assert.deepEqual(didOf(h.run('one')[0]), [['one', ['Первая готова.']]]);
  const line = `${JSON.stringify(wraps(at(1, 10, 1), 'w2', 'Вторая готова.'))}\n`;
  h.add('one', line.slice(0, 40));
  assert.deepEqual(didOf(h.run('one')[0]), [['one', ['Первая готова.']]]);
  h.add('one', line.slice(40));
  assert.deepEqual(didOf(h.run('one')[0]), [['one', ['Первая готова.', 'Вторая готова.']]]);
  // The chat is gone from the app, and its work stays.
  assert.deepEqual(didOf(h.run()[0]), [['one', ['Первая готова.', 'Вторая готова.']]]);
});

test('a fork reports its own work and not its parent’s', () => {
  const h = home();
  const past = [asks(at(1, 9), 'Do it'), wraps(at(1, 9, 1), 'w1', 'Done by the parent.')];
  h.chat('fork', 2);
  h.chat('parent', 1);
  h.write('parent', past);
  h.write('fork', [...past, asks(at(1, 10), 'More'), wraps(at(1, 10, 1), 'w2', 'Done by the fork.')]);
  assert.deepEqual(didOf(h.run('fork', 'parent')[0]), [['parent', ['Done by the parent.']], ['fork', ['Done by the fork.']]]);
});

test('pages put online and pull requests opened are linked, without their keys', () => {
  const h = home();
  h.chat('one', 1);
  h.write('one', [
    asks(at(1, 9), 'Publish'),
    calls(at(1, 9, 1), 'c1', 'mcp__claude-artifacts__publish_files', { title: 'Search' }),
    answers(at(1, 9, 2), 'c1', [{ type: 'text', text: '{"url":"https://claude.ai/artifact/AbC12?sk=secret"}' }]),
    calls(at(1, 9, 3), 'c4', 'mcp__claude-artifacts__edit_version', { slug: 'x' }),
    answers(at(1, 9, 3), 'c4', '{"url":"https://claude.ai/artifact/Named"}'),
    calls(at(1, 9, 3), 'c2', 'Bash', { command: 'gh pr create --fill' }),
    answers(at(1, 9, 4), 'c2', 'https://github.com/acme/app/pull/7\n'),
    calls(at(1, 9, 5), 'c3', 'Bash', { command: 'gh pr view 9' }),
    answers(at(1, 9, 6), 'c3', 'https://github.com/acme/app/pull/9\n'),
    wraps(at(1, 9, 7), 'w1', 'Online.'),
  ]);
  // The app knows the title that the update left out.
  h.record('one', { publishedArtifacts: [{ url: 'https://claude.ai/artifact/Named', title: 'Map' }] });
  assert.deepEqual(h.run('one')[0].chats[0].links, [
    { url: 'https://claude.ai/artifact/AbC12', title: 'Search' },
    { url: 'https://claude.ai/artifact/Named', title: 'Map' },
    { url: 'https://github.com/acme/app/pull/7', title: null },
  ]);
});

test('the Notion pages a chat changed are counted, also across runs and after an older version', () => {
  const h = home();
  const page = '01234567-89ab-cdef-0123-456789abcdef';
  const change = (id) => calls(at(1, 9), id, 'mcp__notion__notion-update-page', { page_id: page, content: page });
  h.chat('one', 1);
  h.write('one', [asks(at(1, 8), 'Update the brief'), change('a'), calls(at(1, 9), 'b', 'mcp__notion__notion-fetch', { id: page })]);
  h.run('one');
  h.add('one', `${JSON.stringify(change('c'))}\n`);
  h.run('one');
  assert.deepEqual(h.pages(), { local_one: { [page.replace(/-/g, '')]: 2 } });
  // A state kept before pages were counted is read again from its start.
  h.forget('one');
  h.run('one');
  assert.deepEqual(h.pages(), { local_one: { [page.replace(/-/g, '')]: 2 } });
});
