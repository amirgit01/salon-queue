import { useCallback, useEffect, useState } from 'react';
import { AddForm, LoginForm, TimeZones, useSession } from './admin.jsx';
import { api } from './api.js';

export default function Platform() {
  const auth = useSession('salon-platform');

  async function login(values) {
    const { session } = await api('/platform/login', { method: 'POST', body: values });
    auth.save(session);
  }

  return (
    <main>
      {auth.session
        ? <Salons {...auth} />
        : <LoginForm title="Platform admin" onSubmit={login} fields={[
            { name: 'password', type: 'password', placeholder: 'Password', autoComplete: 'current-password' },
          ]} />}
    </main>
  );
}

const slugify = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

function Salons({ save, request, error }) {
  const [salons, setSalons] = useState(null);

  const load = useCallback(async () => {
    const list = await request('/platform/salons');
    if (list) setSalons(list);
  }, [request]);
  useEffect(() => { load(); }, [load]);

  if (!salons) return <p className={error ? 'error' : undefined}>{error || 'Loading…'}</p>;

  async function send(path, method, body) {
    const result = await request(`/platform${path}`, method, body);
    await load();
    return result;
  }

  function resetPassword(salon) {
    const ownerPassword = prompt(`New password for ${salon.ownerEmail} (at least 10 characters)`);
    if (ownerPassword !== null) send(`/salons/${salon.id}`, 'PATCH', { ownerPassword });
  }

  return (
    <>
      <header>
        <h1>Salons</h1>
        <button onClick={() => save(null)}>Log out</button>
      </header>
      {error && <p className="error">{error}</p>}
      {salons.length === 0 && <p>No salons yet.</p>}
      {salons.map((s) => (
        <article key={s.id}>
          <p>
            <strong>{s.name}</strong>{!s.active && <small> · switched off</small>}<br />
            <small>{s.ownerEmail}</small><br />
            <a href={`/s/${s.slug}`}>/s/{s.slug}</a> · <a href={`/s/${s.slug}/admin`}>owner page</a>
          </p>
          <div className="row">
            <button onClick={() => resetPassword(s)}>Reset password</button>
            <button onClick={() => (!s.active || confirm(`Switch off ${s.name}? All its queues will be cancelled.`))
              && send(`/salons/${s.id}`, 'PATCH', { active: !s.active })}>
              {s.active ? 'Switch off' : 'Switch on'}
            </button>
          </div>
        </article>
      ))}

      <h2>New salon</h2>
      <AddForm button="Create salon"
        initial={{ timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }}
        onSubmit={(v) => send('/salons', 'POST', { ...v, slug: v.slug || slugify(v.name ?? '') })}
        fields={[
          { name: 'name', label: 'Salon name', required: true },
          { name: 'slug', label: 'Link name (optional)', placeholder: 'made from the salon name' },
          { name: 'timezone', label: 'Time zone', list: 'timezones', required: true },
          { name: 'countryCode', label: 'Phone country code, without +', inputMode: 'numeric' },
          { name: 'ownerEmail', label: 'Owner email', type: 'email', autoComplete: 'off', required: true },
          { name: 'ownerPassword', label: 'Owner password (10 or more characters)', type: 'password',
            autoComplete: 'new-password', minLength: 10, required: true },
        ]} />
      <TimeZones />
    </>
  );
}
