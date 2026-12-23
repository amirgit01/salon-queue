// Shared by the owner and platform pages.
import { useCallback, useState } from 'react';
import { api } from './api.js';

// A login saved under `key`, and requests made with it.
export function useSession(key) {
  const [session, setSession] = useState(() => localStorage.getItem(key));
  const [error, setError] = useState('');

  const save = useCallback((value) => {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
    setSession(value);
  }, [key]);

  // Resolves to the reply, or undefined after showing the error.
  const request = useCallback(async (path, method = 'GET', body) => {
    try {
      const data = await api(path, { method, body, session });
      if (method !== 'GET') setError('');
      return data;
    } catch (e) {
      if (e.status === 401) save(null);
      else setError(e.message);
    }
  }, [session, save]);

  return { session, save, request, error };
}

export function LoginForm({ title, fields, onSubmit }) {
  const [values, setValues] = useState({});
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    try {
      await onSubmit(values);
    } catch (e) {
      setError(e.message);
    }
  }

  return (
    <form onSubmit={submit}>
      <h1>{title}</h1>
      {fields.map(({ name, ...input }) => (
        <input key={name} required {...input} value={values[name] ?? ''}
          onChange={(e) => setValues({ ...values, [name]: e.target.value })} />
      ))}
      {error && <p className="error">{error}</p>}
      <button className="primary">Log in</button>
    </form>
  );
}

// A form that clears itself once `onSubmit` returns something.
export function AddForm({ fields, initial = {}, button, onSubmit, children }) {
  const [values, setValues] = useState(initial);

  async function submit(event) {
    event.preventDefault();
    if (await onSubmit(values)) setValues(initial);
  }

  return (
    <form onSubmit={submit}>
      {fields.map(({ name, label, ...input }) => (
        <label key={name}>
          {label}
          <input {...input} value={values[name] ?? ''}
            onChange={(e) => setValues({ ...values, [name]: e.target.value })} />
        </label>
      ))}
      {children}
      <button className="primary">{button}</button>
    </form>
  );
}

export const TimeZones = () => (
  <datalist id="timezones">
    {Intl.supportedValuesOf('timeZone').map((zone) => <option key={zone} value={zone} />)}
  </datalist>
);
