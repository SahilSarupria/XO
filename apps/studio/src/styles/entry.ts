/**
 * Every global stylesheet and font the Studio UI needs, in cascade order. BOTH entries (the web `src/main.tsx` and the
 * desktop `desktop/main.tsx`) import this one module, so a stylesheet or font added here reaches both and the two
 * can never drift apart again (the desktop app once shipped without the sign-in styles, the kit and the fonts).
 */
import '@fontsource-variable/instrument-sans';
import '@fontsource-variable/jetbrains-mono';
import '@fontsource-variable/inter';
import '@fontsource-variable/space-grotesk';
import './tokens.css';
import './app.css';
import './kit.css';
import './signin.css';
import './workspaces.css';
import './home.css';
import './goals.css';
