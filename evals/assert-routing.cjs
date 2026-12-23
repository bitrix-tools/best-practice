module.exports = (output, { test }) => {
  const { required, forbidden } = test.metadata;
  const read = new Set(output.readFiles);
  const missing = required.filter((file) => !read.has(file));
  const unexpected = forbidden === '*' ? [...read] : forbidden.filter((file) => read.has(file));
  const pass = missing.length === 0 && unexpected.length === 0;
  const reason = [
    missing.length && `Не прочитаны обязательные правила: ${missing.join(', ')}`,
    unexpected.length && `Прочитаны запрещённые правила: ${unexpected.join(', ')}`,
  ].filter(Boolean).join('. ');
  return { pass, score: Number(pass), reason: reason || 'Маршрутизация соответствует сценарию' };
};
