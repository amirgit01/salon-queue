import { createRoot } from 'react-dom/client';
import Barber from './Barber.jsx';
import Customer from './Customer.jsx';
import Owner from './Owner.jsx';
import Platform from './Platform.jsx';
import './styles.css';

// Each salon has its own links: /s/<salon>, /s/<salon>/barber and /s/<salon>/admin.
const [, slug, section = ''] = location.pathname.match(/^\/s\/([a-z0-9-]+)(?:\/(barber|admin))?\/?$/) ?? [];
const Page = { '': Customer, barber: Barber, admin: Owner }[section];

function choose() {
  if (/^\/platform\/?$/.test(location.pathname)) return <Platform />;
  if (slug) return <Page slug={slug} />;
  return <main><h1>Salon Queue</h1><p>Scan your salon's QR code or open the link it gave you.</p></main>;
}

createRoot(document.getElementById('root')).render(choose());
