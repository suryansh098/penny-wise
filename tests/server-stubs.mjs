import { AsyncLocalStorage } from "node:async_hooks";

const session = new AsyncLocalStorage();
export const asUser = (id, run) => session.run({ id }, run);
export const currentUser = async () => session.getStore() ?? null;
export const revalidatePath = () => {};
export const redirect = (path) => { throw new Error(`Redirect to ${path}`); };
