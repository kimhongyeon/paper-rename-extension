// Keep the toolbar document independent of the React, bibliography and AI modules.
// Chrome can display it as soon as the small entry script and styles are ready.
import '../../ui/styles/app.css';

export const mounted = import('./mount');
