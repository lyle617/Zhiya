# Third-party notices

Zhiya (知芽) is an independent exam2pdf derivative distributed under the [PolyForm Noncommercial 1.0.0 license](LICENSE). Upstream repositories and pinned revisions are recorded in [sources.lock.json](../sources.lock.json).

## cn-math-taxonomy

- Graph, question bank and curriculum data from [xiaoyang111222/cn-math-taxonomy](https://github.com/xiaoyang111222/cn-math-taxonomy/tree/f668a93a1c8b9054e4d6b49327fda73dd8d8afc5) at `f668a93a1c8b9054e4d6b49327fda73dd8d8afc5`.
- The [diagnostic engine](https://github.com/lyle617/cn-math-taxonomy/tree/1086f12823d0c13ff9cac5d5689dbf94ec3a028a/diagnose) and bundled graph assets retain the independently pinned fork revision `1086f12823d0c13ff9cac5d5689dbf94ec3a028a`.
- License [CC BY-NC 4.0](vendor/cn-math-taxonomy/LICENSE).
- The modified diagnostic engine records assisted responses separately from independent evidence. The graph, question bank, source record and licenses for bundled graph libraries remain in `vendor/cn-math-taxonomy/`.

The derivative also adds student-scoped records, Pi-assisted review and practice, family accounts, encrypted configuration and server-side PDF rendering. It is an independent project.

## Distributed dependencies

- [PDF.js](https://github.com/mozilla/pdf.js), Apache 2.0. Keep the dependency license and the notices shipped with its CMaps, ICC profiles, standard fonts and WebAssembly decoders.
- [Playwright](https://github.com/microsoft/playwright), Apache 2.0. Chromium and other browser distributions carry their own notices.
- [KaTeX](https://github.com/KaTeX/KaTeX), MIT. Keep the package license and applicable font notices.
- [Pi AI](https://github.com/earendil-works/pi) (`@earendil-works/pi-ai` 1.5.2), MIT.
- [Math.js](https://github.com/josdejong/mathjs) 15.2.0, Apache 2.0.

Dependency versions are pinned in `package-lock.json`. Imported content and user files keep their respective licenses.
