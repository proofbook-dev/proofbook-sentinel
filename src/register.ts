/**
 * The zero-code entry point:
 *
 *   NODE_OPTIONS='--import proofbook-sentinel/register' node app.js
 *   node --import proofbook-sentinel/register app.js
 *   node --require proofbook-sentinel/register app.cjs
 *
 * Patching happens synchronously on import so calls made during
 * application startup are counted too.
 */
import { start, configFromEnv } from "./start.js";

start(configFromEnv());
