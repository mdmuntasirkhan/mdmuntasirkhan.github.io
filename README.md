\# Md Muntasir Khan | Portfolio Site



My personal portfolio, live at \*\*https://mdmuntasirkhan.github.io/\*\*



!\[Screenshot of the portfolio home page](docs/screenshot.png)



<!-- Write 2 or 3 sentences here in your own words: why you built the site, and why it looks like a game HUD. -->

A single-page portfolio for my game programming work. The look comes from two of my own games: the lock-on targeting screen in \*\*Alpha Wing EX Remake\*\* and the inventory screen in \*\*Cube\*\*.



\## What is on the site



\- \*\*Targets:\*\* my projects, each with a screenshot viewer, a readout of the stack and my role, and links to the code.

\- \*\*Skill pack:\*\* my skills laid out like an inventory grid. Click an item to see where I used it. Cells outlined in red are skills I have not used yet and am working toward.

\- \*\*Contact:\*\* email and links.

\- \*\*Header heartbeat:\*\* a small ECG line drawn on a canvas. It keeps its last 90 samples in a ring buffer, the same idea as the heartbeat panel in Cube.



\## Built with



\- HTML, CSS and plain JavaScript. No framework and no build step.

\- Fonts: \[VT323](https://fonts.google.com/specimen/VT323) and \[Share Tech Mono](https://fonts.google.com/specimen/Share+Tech+Mono), both under the SIL Open Font License. The font files are in `fonts/`.

\- Screenshots are saved as WebP to keep the page light.

\- Works on phones, supports keyboard navigation, and respects the reduced motion setting.



\## Folder layout



```

index.html        the page

css/style.css     colors, layout and the lock-on corner brackets

js/main.js        screenshot viewer, skill grid and the heartbeat line

img/              screenshots from Alpha Wing EX Remake and Cube

fonts/            VT323 and Share Tech Mono, with their licenses

docs/             the screenshot used in this README

```



\## Run it on your computer



Open `index.html` in a browser. Or, to serve it like a real site, run this in the project folder and open http://localhost:8000:



```

python -m http.server 8000

```



\## Hosting



The site runs on GitHub Pages, straight from the `main` branch of this repo.



\## About the art and the code



\- All screenshots are from games I work on: Alpha Wing EX Remake and Cube. The 3D models in Alpha Wing are mine, made in Blender. The textures and icons in Cube are AI-generated placeholders.

\- The code for this site was written with AI assistance. The design direction, the screenshots and the project details are mine.



\## Credits



Fonts by their authors under the SIL Open Font License (see `fonts/`).

