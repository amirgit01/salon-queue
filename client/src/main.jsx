import { createRoot } from 'react-dom/client';
import Barber from './Barber.jsx';
import Customer from './Customer.jsx';
import './styles.css';

const Page = location.pathname.replace(/\/$/, '') === '/barber' ? Barber : Customer;
createRoot(document.getElementById('root')).render(<Page />);
