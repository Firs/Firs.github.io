# Nede — static bilingual reader

No server, no accounts, no analytics. Dutch left, English right. Tap a row to highlight the pair.

## Open

From this directory:

```
python3 -m http.server 8080
```

Then open http://localhost:8080/

`index.html` can also be opened as a `file://` URL: chapter data has a `.json.js` twin that the reader falls back to.

## Library

Published public-domain Dutch/English pairs (Gutenberg / Statenvertaling), plus Walden.
