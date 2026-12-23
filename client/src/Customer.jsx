import { useCallback, useEffect, useState } from 'react';
import { api, useQueueUpdates } from './api.js';

const ENDED = {
  done: 'All done. Thanks for visiting!',
  cancelled: 'Your token was cancelled.',
  skipped: "You were skipped because you didn't arrive in time.",
  noshow: 'You were marked as a no-show.',
};

export default function Customer({ slug }) {
  // One saved token per salon.
  const key = `salon-token:${slug}`;
  const [secret, setSecret] = useState(() => localStorage.getItem(key));
  const [options, setOptions] = useState(null);
  const [error, setError] = useState('');

  const save = useCallback((value) => {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
    setSecret(value);
  }, [key]);
  const leave = useCallback(() => save(null), [save]);

  // Reloaded whenever the booking form comes back, so queue lengths are current.
  useEffect(() => {
    if (!secret) api(`/salons/${slug}/options`).then(setOptions, (e) => setError(e.message));
  }, [slug, secret]);
  useEffect(() => { if (options) document.title = options.salon.name; }, [options]);

  return (
    <main>
      <h1>{options?.salon.name ?? 'Salon Queue'}</h1>
      {secret && <Ticket secret={secret} onLeave={leave} />}
      {!secret && (options
        ? <Booking slug={slug} options={options} onBooked={save} />
        : <p className={error ? 'error' : undefined}>{error || 'Loading…'}</p>)}
    </main>
  );
}

function Booking({ slug, options, onBooked }) {
  const [barberId, setBarberId] = useState(null);
  const [serviceId, setServiceId] = useState(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const token = await api(`/salons/${slug}/tokens`, { method: 'POST', body: { barberId, serviceId, name, phone } });
      onBooked(token.secret);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <h2>Barber</h2>
      <Choices items={options.barbers} value={barberId} onChange={setBarberId}
        detail={(b) => `${b.waiting} in queue`} />
      <h2>Service</h2>
      <Choices items={options.services} value={serviceId} onChange={setServiceId}
        detail={(s) => `${s.minutes} min`} />
      <h2>Your details</h2>
      <input placeholder="Name" autoComplete="name" maxLength={40} required
        value={name} onChange={(e) => setName(e.target.value)} />
      <input placeholder="Phone number" type="tel" autoComplete="tel" required
        value={phone} onChange={(e) => setPhone(e.target.value)} />
      <p><small>We'll send queue updates to this number on WhatsApp.</small></p>
      {error && <p className="error">{error}</p>}
      <button className="primary" disabled={busy || !barberId || !serviceId}>Get my token</button>
    </form>
  );
}

function Choices({ items, value, onChange, detail }) {
  return (
    <div className="choices">
      {items.map((item) => (
        <button type="button" key={item.id} aria-pressed={value === item.id} onClick={() => onChange(item.id)}>
          <span>{item.name}</span>
          <small>{detail(item)}</small>
        </button>
      ))}
    </div>
  );
}

function Ticket({ secret, onLeave }) {
  const [token, setToken] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    api(`/tokens/${secret}`).then(
      (t) => { setToken(t); setError(''); },
      (e) => (e.status === 404 ? onLeave() : setError('Connection lost. Retrying…')),
    );
  }, [secret, onLeave]);
  useEffect(load, [secret]);
  useQueueUpdates(token?.barberId, load);

  if (!token) return <p>{error || 'Loading…'}</p>;

  async function send(path, method) {
    try {
      await api(`/tokens/${secret}${path}`, { method });
      setError('');
    } catch (e) {
      setError(e.message);
    }
    load();
  }

  const { status, arrived } = token;
  return (
    <>
      <section className="card">
        <small>Token</small>
        <strong className="number">{token.number}</strong>
        <p>{token.name}, with {token.barber}</p>
      </section>

      {ENDED[status] && <p className="banner">{ENDED[status]}</p>}
      {status === 'serving' && <p className="banner go">You're in the chair.</p>}
      {status === 'called' && (
        <p className="banner go">
          {arrived
            ? "You're checked in. Your barber will be with you shortly."
            : `It's your turn! Get to the salon and tap "I'm here" by ${clock(token.arriveBy)}.`}
        </p>
      )}
      {status === 'waiting' && token.leaveNow && <p className="banner go">Leave now</p>}

      {status === 'waiting' && (
        <section className="stats">
          <div><small>Position</small><strong>{token.position}</strong></div>
          <div><small>Estimated wait</small><strong>{token.eta} min</strong></div>
        </section>
      )}

      {error && <p className="error">{error}</p>}
      {status === 'called' && !arrived && (
        <button className="primary" onClick={() => send('/arrive', 'POST')}>I'm here</button>
      )}
      {(status === 'waiting' || status === 'called') && (
        <button onClick={() => confirm('Cancel your token?') && send('', 'DELETE')}>Cancel token</button>
      )}
      {ENDED[status] && <button className="primary" onClick={onLeave}>Book again</button>}
    </>
  );
}

const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
