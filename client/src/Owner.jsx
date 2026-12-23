import { useCallback, useEffect, useState } from 'react';
import { AddForm, LoginForm, TimeZones, useSession } from './admin.jsx';
import { api } from './api.js';

export default function Owner({ slug }) {
  const auth = useSession(`salon-owner:${slug}`);

  async function login(values) {
    const { session, salon } = await api('/owner/login', { method: 'POST', body: values });
    if (salon.slug === slug) return auth.save(session);
    // Signed in from another salon's link: go to this owner's own page.
    localStorage.setItem(`salon-owner:${salon.slug}`, session);
    location.assign(`/s/${salon.slug}/admin`);
  }

  return (
    <main>
      {auth.session
        ? <Dashboard slug={slug} {...auth} />
        : <LoginForm title="Owner login" onSubmit={login} fields={[
            { name: 'email', type: 'email', placeholder: 'Email', autoComplete: 'username' },
            { name: 'password', type: 'password', placeholder: 'Password', autoComplete: 'current-password' },
          ]} />}
    </main>
  );
}

function Dashboard({ slug, save, request, error }) {
  const [data, setData] = useState(null);
  const [queues, setQueues] = useState([]);
  const link = `${location.origin}/s/${slug}`;

  const load = useCallback(async () => {
    const [details, lines] = await Promise.all([request('/owner/salon'), request('/owner/queues')]);
    if (details) setData(details);
    if (lines) setQueues(lines);
  }, [request]);

  useEffect(() => {
    load();
    const timer = setInterval(load, 10_000);
    return () => clearInterval(timer);
  }, [load]);

  if (!data) return <p className={error ? 'error' : undefined}>{error || 'Loading…'}</p>;

  async function send(path, method, body) {
    const result = await request(`/owner${path}`, method, body);
    await load();
    return result;
  }
  // Ask for a new value; cancelling changes nothing.
  function change(path, field, question, current = '') {
    const value = prompt(question, current);
    if (value !== null) send(path, 'PATCH', { [field]: value });
  }
  function toggle(path, item, warning) {
    if (!item.active || confirm(warning)) send(path, 'PATCH', { active: !item.active });
  }

  return (
    <>
      <header>
        <h1>{data.salon.name}</h1>
        <button onClick={() => save(null)}>Log out</button>
      </header>
      {error && <p className="error">{error}</p>}

      <h2>Your links</h2>
      <article>
        <p>Customers (put this in your QR code):<br /><a href={link}>{link}</a></p>
        <button onClick={() => navigator.clipboard.writeText(link)}>Copy customer link</button>
        <p>Barbers:<br /><a href={`${link}/barber`}>{link}/barber</a></p>
      </article>

      <h2>Queues now</h2>
      {queues.map((q) => (
        <article key={q.id}>
          <strong>{q.name}</strong>
          {q.tokens.length === 0 && <p>No one waiting.</p>}
          {q.tokens.map((t) => (
            <p key={t.number}>
              #{t.number} {t.name}, {t.service}
              <small> · {t.status === 'waiting' ? `${t.eta} min` : t.status}</small>
            </p>
          ))}
        </article>
      ))}

      <h2>Barbers</h2>
      {data.barbers.map((b) => (
        <article key={b.id}>
          <p><strong>{b.name}</strong>{!b.active && <small> · switched off</small>}</p>
          <div className="row">
            <button onClick={() => change(`/barbers/${b.id}`, 'name', 'New name', b.name)}>Rename</button>
            <button onClick={() => change(`/barbers/${b.id}`, 'pin', `New PIN for ${b.name} (4 to 8 digits)`)}>
              New PIN
            </button>
            <button onClick={() => toggle(`/barbers/${b.id}`, b, `Switch off ${b.name}? Their queue will be cancelled.`)}>
              {b.active ? 'Switch off' : 'Switch on'}
            </button>
          </div>
        </article>
      ))}
      <AddForm button="Add barber" onSubmit={(v) => send('/barbers', 'POST', v)} fields={[
        { name: 'name', label: 'Name', maxLength: 40, required: true },
        { name: 'pin', label: 'PIN (4 to 8 digits)', inputMode: 'numeric', pattern: '\\d{4,8}', required: true },
      ]} />

      <h2>Services</h2>
      {data.services.map((s) => (
        <article key={s.id}>
          <p><strong>{s.name}</strong> · {s.minutes} min{!s.active && <small> · switched off</small>}</p>
          <div className="row">
            <button onClick={() => change(`/services/${s.id}`, 'name', 'New name', s.name)}>Rename</button>
            <button onClick={() => change(`/services/${s.id}`, 'minutes', 'Minutes (5 to 240)', s.minutes)}>
              Minutes
            </button>
            <button onClick={() => toggle(`/services/${s.id}`, s, `Stop offering ${s.name}?`)}>
              {s.active ? 'Switch off' : 'Switch on'}
            </button>
          </div>
        </article>
      ))}
      <AddForm button="Add service" onSubmit={(v) => send('/services', 'POST', v)} fields={[
        { name: 'name', label: 'Name', maxLength: 40, required: true },
        { name: 'minutes', label: 'Minutes', type: 'number', min: 5, max: 240, required: true },
      ]} />

      <h2>Salon settings</h2>
      <AddForm button="Save settings" initial={data.salon} onSubmit={async (v) => {
        await send('/salon', 'PATCH', { name: v.name, timezone: v.timezone, countryCode: v.countryCode });
        return false; // keep what was typed
      }} fields={[
        { name: 'name', label: 'Salon name', required: true },
        { name: 'timezone', label: 'Time zone', list: 'timezones', required: true },
        { name: 'countryCode', label: 'Phone country code, without +', inputMode: 'numeric' },
      ]} />
      <TimeZones />
    </>
  );
}
