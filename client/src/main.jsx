import { createRoot } from 'react-dom/client';
import Barber from './Barber.jsx';
import Customer from './Customer.jsx';
import './styles.css';

// Each salon has its own links: /s/<salon> and /s/<salon>/barber.
const [, slug, barber] = location.pathname.match(/^\/s\/([a-z0-9-]+)(\/barber)?\/?$/) ?? [];
const Page = barber ? Barber : Customer;

createRoot(document.getElementById('root')).render(slug
  ? <Page slug={slug} />
  : <main><h1>Salon Queue</h1><p>Scan your salon's QR code or open the link it gave you.</p></main>);
