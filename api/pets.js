// Only someone who knows ADMIN_PASSWORD can change anything. Visitors can only read.
const crypto = require('crypto');
const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

async function redis(...cmd) {
  const r = await fetch(URL_, { method: 'POST', headers: { Authorization: 'Bearer ' + TOKEN }, body: JSON.stringify(cmd) });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}
const hash = s => crypto.createHash('sha256').update(String(s)).digest();

module.exports = async (req, res) => {
  try {
    if (!URL_ || !TOKEN) return res.status(500).json({ error: 'Database not connected yet' });
    if (req.method === 'GET') {
      const raw = (await redis('HGETALL', 'pets')) || [];
      const pets = raw.filter((_, i) => i % 2).map(s => JSON.parse(s));
      return res.json(pets.sort((a, b) => a.created - b.created));
    }
    if (req.method !== 'POST') return res.status(405).end();
    const pass = process.env.ADMIN_PASSWORD;
    if (!pass || !crypto.timingSafeEqual(hash(req.headers['x-admin']), hash(pass))) {
      await new Promise(r => setTimeout(r, 1500));
      return res.status(401).json({ error: 'Wrong password' });
    }
    const { action, pet, id, note } = req.body || {};
    if (action === 'delete') await redis('HDEL', 'pets', id);
    if (action === 'save' || action === 'undo') {
      const key = action === 'undo' ? id : pet.id || crypto.randomUUID();
      const stored = await redis('HGET', 'pets', key);
      const old = stored ? JSON.parse(stored) : null;
      let next;
      if (action === 'undo') {
        if (!old || old.history.length < 2) return res.status(400).json({ error: 'Nothing to undo' });
        old.history.pop();
        const last = old.history[old.history.length - 1];
        next = { ...old, value: last.value, demand: last.demand };
      } else {
        next = {
          id: key, created: old ? old.created : Date.now(),
          name: String(pet.name).slice(0, 60), variant: pet.variant, image: String(pet.image || '').slice(0, 60000),
          value: String(pet.value).slice(0, 20), demand: Math.min(10, Math.max(0, Number(pet.demand) || 0)),
          history: old ? old.history : []
        };
        if (!old || old.value !== next.value || old.demand !== next.demand)
          next.history = [...next.history, { t: Date.now(), value: next.value, demand: next.demand, note: String(note || '').slice(0, 120) }].slice(-60);
      }
      await redis('HSET', 'pets', key, JSON.stringify(next));
    }
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
};
