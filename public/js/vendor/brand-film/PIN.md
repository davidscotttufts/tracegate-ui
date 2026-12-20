# brand-film motion parts, vendored

From https://github.com/davidscotttufts/brand-film at 654d069 (main after 1.7.0, with PR #14's #2 pencil),
`motion/`, byte-identical. Tracegate UI's dashboard sets the annotated chart's pencilStyle to 'classic'.
brand-film is MIT (LICENSE); the ported third-party parts carry their own MIT notices (NOTICE.md:
Manim Community, Lemo-Opuscar by LemoLab). Each file names its source in its header.

Copied: color.mjs, tokens.mjs, core/{easing,counter,physics}.mjs, scenes/stat-counter.mjs,
scenes/dataviz/{engine,annotated-chart}.mjs, scenes/iso/{engine,iso-process}.mjs,
scenes/physics/{common,physics-bars}.mjs. Tracegate UI drives them through public/js/motion.js.
To update: copy the same files from a newer brand-film and change the commit above.

