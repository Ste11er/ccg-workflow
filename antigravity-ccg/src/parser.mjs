const usageFields = [
  'input_tokens',
  'cached_input_tokens',
  'output_tokens',
  'reasoning_output_tokens',
];

export function addUsage(previous, current) {
  return Object.fromEntries(usageFields.map(field => [
    field,
    (previous?.[field] ?? 0) + (Number.isFinite(current?.[field]) ? current[field] : 0),
  ]));
}

export function createCodexParser() {
  let sessionId = null;
  let turns = 0;
  let turnFailed = false;
  let usage = addUsage();
  const messages = [];
  const errors = [];

  return {
    push(line) {
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        return;
      }

      switch (event?.type) {
        case 'thread.started':
          if (typeof event.thread_id === 'string') sessionId = event.thread_id;
          break;
        case 'item.completed':
          if (event.item?.type === 'agent_message' && typeof event.item.text === 'string') {
            messages.push(event.item.text);
          }
          break;
        case 'error':
        case 'turn.failed': {
          if (event.type === 'turn.failed') turnFailed = true;
          const message = event.error?.message ?? event.message;
          if (typeof message === 'string') errors.push(message);
          break;
        }
        case 'turn.completed':
          turns++;
          usage = addUsage(usage, event.usage);
          break;
      }
    },
    result() {
      return {
        sessionId,
        lastMessage: messages.at(-1) ?? '',
        message: messages.join('\n\n'),
        errors: [...errors],
        usage: { ...usage },
        turns,
        turnFailed,
      };
    },
  };
}
