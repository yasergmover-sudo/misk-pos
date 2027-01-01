/* Loaded with --import before a test file: supplies the Node 16 globals the
   suite and the worker use, then installs the module redirects. */
import { register } from 'node:module';
import { installGlobals } from '../runtime.mjs';

installGlobals();
register('./resolve-hook.mjs', import.meta.url);
