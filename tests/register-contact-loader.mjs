/**
 * Registration shim for the contact test loader.
 *
 * `globalPreload()` no longer fires in Node 24, so a loader passed to
 * `--import` must register itself through `node:module`'s `register()` API
 * at top level. This file does exactly that.
 *
 * Usage: node --import ./tests/register-contact-loader.mjs --test tests/contact-route-handler.test.js
 */

import { register } from "node:module";
import { pathToFileURL } from "node:url";

register("./contact-loader.mjs", pathToFileURL(import.meta.filename));