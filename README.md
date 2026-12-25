# Loft

Phone web app that detects wheelies, stoppies, circles and launches from the motion sensor and GPS. No build step.

- `engine.js` detection, no DOM. Thresholds are in `RULES`.
- `sim.js` simulated rides, for the demo and tests
- `app.js`, `style.css`, `index.html` the app
- `sw.js` offline cache. Bump `V` on every release.

`npm test` runs the engine tests. `npm start` serves it locally.

## Put it on a phone
Phones only give a page motion and GPS over **https**. Host this folder on any static https host (GitHub Pages, Netlify, Cloudflare Pages), open it on the phone, and choose Add to Home Screen.

## Limits
- The app must stay open with the screen on; it holds a wake lock. Browsers stop motion events when locked.
- iPhone asks for one tap each time the app is opened. Android starts by itself after the first ride.
- Accuracy has been checked against simulated rides only, not a real bike.
