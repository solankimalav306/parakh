// A tiny OpenAI-compatible mock used ONLY to exercise Parakh's LLM plumbing (structured output, cache,
// redaction, call log) without a real key. It does not judge anything: it echoes plausible structured answers.
import http from 'http';

let calls = 0;
const answerFor = (task, userText) => {
  if (/classify/i.test(task)) return { type: /bank|account|ifsc|sort/i.test(userText) ? 'bank_proof' : 'tax_registration' };
  if (/extract/i.test(task)) {
    const acct = userText.match(/<BANK_ACCT_\d+>/)?.[0];
    const holder = userText.match(/<HOLDER_\d+>/)?.[0];
    return { ...(acct && { accountNumber: acct }), ...(holder && { accountHolder: holder }) };
  }
  if (/disamb/i.test(task)) return { verdict: 'different_entity' };
  if (/ping/i.test(task)) return { ok: true };
  return {};
};

http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    calls++;
    const j = JSON.parse(body || '{}');
    const user = (j.messages ?? []).filter((m) => m.role === 'user').map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join('\n');
    const tool = j.tools?.[0]?.function?.name;
    const task = tool ?? j.response_format?.json_schema?.name ?? '';
    console.log(`[mock-llm] call #${calls} task=${task} payload="${user.slice(0, 90).replace(/\n/g, ' ')}…"`);
    const ans = answerFor(task, user);
    const message = tool
      ? { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: tool, arguments: JSON.stringify(ans) } }] }
      : { role: 'assistant', content: JSON.stringify(ans) };
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ id: 'x', object: 'chat.completion', created: 0, model: 'mock', choices: [{ index: 0, message, finish_reason: tool ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 120, completion_tokens: 20, total_tokens: 140 } }));
  });
}).listen(8099, () => console.log('mock llm on :8099'));
