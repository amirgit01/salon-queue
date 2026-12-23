import { useCallback, useEffect, useState } from 'react';
import { api, useQueueUpdates } from './api.js';

const LABELS = { serving: 'In chair', called: 'Called', waiting: 'Waiting' };

export default function Barber({ slug }) {
  const key = `salon-barber:${slug}`;
  const [login, setLogin] = useState(() => JSON.parse(localStorage.getItem(key)));

  const save = useCallback((value) => {
    if (value) localStorage.setItem(key, JSON.stringify(value));
    else localStorage.removeItem(key);
    setLogin(value);
  }, [key]);
  const logout = useCallback(() => save(null), [save]);

  return (
    <main>
      {login
        ? <Queue {...login} slug={slug} onLogout={logout} />
        : <Login slug={slug} onLogin={save} />}
    </main>
  );
}

function Login({ slug, onLogin }) {
  const [salon, setSalon] = useState('');
  const [barbers, setBarbers] = useState([]);
  const [barberId, setBarberId] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    api(`/salons/${slug}/options`).then(
      (o) => { setSalon(o.salon.name); setBarbers(o.barbers); },
      (e) => setError(e.message));
  }, [slug]);

  async function submit(event) {
    event.preventDefault();
    try {
      onLogin(await api(`/salons/${slug}/barber/login`, { method: 'POST', body: { barberId: Number(barberId), pin } }));
    } catch (e) {
      setError(e.message);
      setPin('');
    }
  }

  return (
    <form onSubmit={submit}>
      <h1>{salon || 'Salon Queue'}</h1>
      <h2>Barber login</h2>
      <select value={barberId} onChange={(e) => setBarberId(e.target.value)} required>
        <option value="">Who are you?</option>
        {barbers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
      </select>
      <input type="password" inputMode="numeric" autoComplete="off" placeholder="PIN" required
        value={pin} onChange={(e) => setPin(e.target.value)} />
      {error && <p className="error">{error}</p>}
      <button className="primary">Log in</button>
    </form>
  );
}

function Queue({ session, barber, slug, onLogout }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const fail = useCallback((e) => (e.status === 401 ? onLogout() : setError(e.message)), [onLogout]);
  const load = useCallback(() => api('/barber/queue', { session }).then(setData, fail), [session]);
  useEffect(() => { load(); }, [load]);
  useQueueUpdates(barber.id, load);

  // Returns true on success, so forms know when to clear.
  async function post(path, body) {
    setBusy(true);
    setError('');
    let ok = false;
    try {
      await api(`/barber${path}`, { method: 'POST', session, body });
      ok = true;
    } catch (e) {
      fail(e);
    }
    await load();
    setBusy(false);
    return ok;
  }

  if (!data) return <p>{error || 'Loading…'}</p>;
  const onBreak = data.breakUntil > Date.now();
  const serving = data.tokens.some((t) => t.status === 'serving');

  return (
    <>
      <header>
        <h1>{barber.name}'s queue</h1>
        <button onClick={onLogout}>Log out</button>
      </header>
      {error && <p className="error">{error}</p>}
      {onBreak && (
        <>
          <p className="banner">On break, {Math.ceil((data.breakUntil - Date.now()) / 60000)} min left</p>
          <button className="primary" disabled={busy} onClick={() => post('/break', { minutes: 0 })}>End break</button>
        </>
      )}

      {data.tokens.length === 0 && <p>No one in the queue.</p>}
      {data.tokens.map((t) => (
        <article key={t.id} className={t.status}>
          <div className="row">
            <strong>#{t.number} {t.name}</strong>
            <small>{LABELS[t.status]}{t.status === 'waiting' && `, ${t.eta} min`}</small>
          </div>
          <p>
            {t.service}
            {t.status !== 'serving' && (t.arrived_at ? ', here' : ', not here yet')}
            {t.phone && <> · <a href={`tel:${t.dial}`}>{t.dial}</a></>}
          </p>
          <div className="row">
            {t.canStart && (
              <button className="primary" disabled={busy} onClick={() => post(`/tokens/${t.id}/start`)}>Start</button>
            )}
            {t.status === 'serving' && (
              <button className="primary" disabled={busy} onClick={() => post(`/tokens/${t.id}/done`)}>Done</button>
            )}
            {t.status !== 'serving' && (
              <button disabled={busy}
                onClick={() => confirm(`Mark ${t.name} as no-show?`) && post(`/tokens/${t.id}/noshow`)}>
                No-show
              </button>
            )}
          </div>
        </article>
      ))}

      {!onBreak && (
        <>
          <h2>Break</h2>
          <div className="row">
            {[15, 30].map((minutes) => (
              <button key={minutes} disabled={busy || serving} onClick={() => post('/break', { minutes })}>
                {minutes} min
              </button>
            ))}
          </div>
          {serving && <small>Finish the current cut to take a break.</small>}
        </>
      )}

      <WalkIn slug={slug} busy={busy} onAdd={(body) => post('/walkins', body)} />
    </>
  );
}

function WalkIn({ slug, busy, onAdd }) {
  const empty = { name: '', phone: '', serviceId: '' };
  const [services, setServices] = useState([]);
  const [form, setForm] = useState(empty);

  useEffect(() => { api(`/salons/${slug}/options`).then((o) => setServices(o.services), () => {}); }, [slug]);
  const field = (key) => ({ value: form[key], onChange: (e) => setForm({ ...form, [key]: e.target.value }) });

  async function submit(event) {
    event.preventDefault();
    if (await onAdd({ ...form, serviceId: Number(form.serviceId) })) setForm(empty);
  }

  return (
    <form onSubmit={submit}>
      <h2>Add walk-in</h2>
      <input placeholder="Name" maxLength={40} required {...field('name')} />
      <input placeholder="Phone (optional)" type="tel" {...field('phone')} />
      <select required {...field('serviceId')}>
        <option value="">Service</option>
        {services.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.minutes} min)</option>)}
      </select>
      <button className="primary" disabled={busy}>Add to queue</button>
    </form>
  );
}
