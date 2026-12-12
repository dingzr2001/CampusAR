# Campus AR prototype

A static, dependency-free junction guidance prototype for scooter riders and car drivers. The browser simulation follows the Figma journey screens and uses real photos from the junction. It does not use live location, camera, signal, or traffic data.

## Run locally

From this directory:

```sh
python3 -m http.server 8000
```

Open <http://localhost:8000/>. Use `?journey=driver` to start with the car journey; the default is the scooter journey. The site also opens directly from `index.html`, although a local server is useful for testing the same URL behavior as hosting.

## Try the journeys

Choose **Scooter rider** or **Car driver** from **Flows**. Use the on-screen action button to move through the approach, red signal, conflict zone, and post-crossing scenes. The car journey has two approach scenes, at 40 m and 20 m. Open **Simulation controls** to advance the simulated position, show the green signal, or switch to low-accuracy map guidance. All distances and signals are simulated. The warning is a design demonstration; people should follow physical signs and traffic signals.

The original photos stay in `img/` on the local machine. The deployed site uses smaller, metadata-free derivatives from `img/web/` so the scenes load quickly.

## Host on GitHub Pages

Push this directory to a GitHub repository. In the repository's **Settings → Pages**, set **Source** to **Deploy from a branch**, select the `main` branch, and choose **/(root)**. The site needs no build step. `index.html` and its relative CSS and JavaScript paths work under both a repository subpath and localhost.

The empty `.nojekyll` file keeps GitHub Pages from processing the static files with Jekyll.

When changing `script.js` or `styles.css`, update the `?v=` value on their links in `index.html` before publishing. This keeps a newly published page from loading older cached assets.

## Conflict zone reports

After the post-crossing scene, choose **Report a conflict zone** while stopped. Select one of the three areas on the junction map, enter a short description, review the highlighted zone on the confirmation step, and save. After saving, you can edit the report, undo the submission, or choose **Run this journey again** to see the saved area in steady yellow on the map and photo scenes. Reports are stored only in that browser's `localStorage`; this static prototype has no server or cross-device sync. Use the `?` icon in the top bar at any time to view the overlay and simulation legend.
