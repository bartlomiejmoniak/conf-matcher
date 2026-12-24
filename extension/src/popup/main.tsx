import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/archivo/latin-400.css';
import '@fontsource/archivo/latin-600.css';
import '@fontsource/archivo/latin-800.css';
import '../../../_ds/modernist-ad0f4f50-9b3d-422b-86fb-2eef560a995f/styles.css';
import '../../../src/app.css';
import './popup.css';
import { Popup } from './Popup';

const dark = matchMedia('(prefers-color-scheme: dark)');
const theme = () => document.documentElement.setAttribute('data-theme', dark.matches ? 'dark' : 'light');
theme();
dark.addEventListener('change', theme);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Popup />
  </StrictMode>,
);
