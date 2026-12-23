import { existsSync } from "node:fs";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (["@clerk/nextjs/server", "next/navigation", "next/cache"].includes(specifier)) {
      return nextResolve(new URL("./server-stubs.mjs", import.meta.url).href, context);
    }
    if (specifier.startsWith("@/")) {
      specifier = new URL(`../${specifier.slice(2)}`, import.meta.url).href;
    }
    if (/^(\.|file:)/.test(specifier) && context.parentURL) {
      const url = new URL(specifier, context.parentURL);
      if (existsSync(new URL(url.href + ".ts"))) specifier = url.href + ".ts";
    }
    return nextResolve(specifier, context);
  },
});
