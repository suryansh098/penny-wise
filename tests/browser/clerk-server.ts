import { cookies } from "next/headers";

export async function currentUser() {
  const session = await cookies();
  return session.has("pennywise-browser-signed-out") ? null : { id: "browser-test-account" };
}
