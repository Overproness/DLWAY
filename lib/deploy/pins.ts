// The libraries a deployment's page loads from a CDN, pinned. Every page the app builds takes them from here, so a version
// is changed in one place; __tests__/lib/ml/exportedPages.test.ts checks them against the installed packages (the
// hash against the installed file, the versions against what the Studio itself runs).

/** The TF.js build a page loads. The hash is of that exact file (the same bytes as the installed @tensorflow/tfjs
 *  dist/tf.min.js), so a changed or tampered file is refused by the browser. Change the version and the hash together. */
export const TFJS_VERSION = "4.22.0";
export const TFJS_URL = `https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@${TFJS_VERSION}/dist/tf.min.js`;
export const TFJS_INTEGRITY = "sha384-vE8hbVJ4lezako5rlvE7bY0BVzWlFhZncPlckrqNwcUQpVtgbENTgZ8TBbnPjZre";

/** The transformers.js a page imports for a Hugging Face model or an encoder. Pinned, so a new major version cannot break an exported
 *  page. A module import cannot carry an integrity hash, which is why this one has none. */
export const TRANSFORMERS_VERSION = "4.2.0";
export const TRANSFORMERS_URL = `https://cdn.jsdelivr.net/npm/@huggingface/transformers@${TRANSFORMERS_VERSION}`;
