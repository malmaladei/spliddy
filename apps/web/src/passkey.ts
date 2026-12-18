// Passkeys (WebAuthn) im Browser: Optionen vom Server umwandeln, Credential zurückschicken.
import { api, type User } from "./api";

const b64uToBuf = (s: string) => {
  const pad = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  return Uint8Array.from(atob(pad), (c) => c.charCodeAt(0)).buffer;
};
const bufToB64u = (b: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(b)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function creationOptions(o: Json): PublicKeyCredentialCreationOptions {
  return {
    ...o,
    challenge: b64uToBuf(o.challenge),
    user: { ...o.user, id: b64uToBuf(o.user.id) },
    excludeCredentials: (o.excludeCredentials ?? []).map((c: Json) => ({ ...c, id: b64uToBuf(c.id) })),
  } as PublicKeyCredentialCreationOptions;
}

function requestOptions(o: Json): PublicKeyCredentialRequestOptions {
  return {
    ...o,
    challenge: b64uToBuf(o.challenge),
    allowCredentials: (o.allowCredentials ?? []).map((c: Json) => ({ ...c, id: b64uToBuf(c.id) })),
  } as PublicKeyCredentialRequestOptions;
}

function credentialJson(cred: PublicKeyCredential): Json {
  const r = cred.response as AuthenticatorAttestationResponse & AuthenticatorAssertionResponse;
  const response: Json = { clientDataJSON: bufToB64u(r.clientDataJSON) };
  if ("attestationObject" in r && r.attestationObject) {
    response.attestationObject = bufToB64u(r.attestationObject);
    response.transports = r.getTransports?.() ?? [];
  }
  if ("authenticatorData" in r && r.authenticatorData) {
    response.authenticatorData = bufToB64u(r.authenticatorData);
    response.signature = bufToB64u(r.signature);
    if (r.userHandle) response.userHandle = bufToB64u(r.userHandle);
  }
  return {
    id: cred.id,
    rawId: bufToB64u(cred.rawId),
    type: cred.type,
    response,
    clientExtensionResults: cred.getClientExtensionResults?.() ?? {},
    authenticatorAttachment: (cred as { authenticatorAttachment?: string }).authenticatorAttachment ?? null,
  };
}

export const passkeysSupported = () => typeof window !== "undefined" && !!window.PublicKeyCredential;

function friendly(err: unknown): Error {
  const name = (err as { name?: string })?.name;
  if (name === "NotAllowedError") return new Error("Abgebrochen");
  if (name === "InvalidStateError") return new Error("Auf diesem Gerät gibt es schon einen Passkey für dieses Konto");
  return err instanceof Error ? err : new Error(String(err));
}

/** Neues Konto, weiteres Gerät (angemeldet) oder per Login-Link. */
export async function registerPasskey(args: { name?: string; invite?: string; login_link?: string }): Promise<User> {
  const { challenge_id, options } = await api<{ challenge_id: string; options: Json }>("/api/auth/register/options", {
    method: "POST",
    json: args,
  });
  let cred: PublicKeyCredential;
  try {
    cred = (await navigator.credentials.create({ publicKey: creationOptions(options) })) as PublicKeyCredential;
  } catch (e) {
    throw friendly(e);
  }
  const res = await api<{ user: User }>("/api/auth/register/verify", {
    method: "POST",
    json: { challenge_id, credential: credentialJson(cred) },
  });
  return res.user;
}

export async function loginWithPasskey(): Promise<User> {
  const { challenge_id, options } = await api<{ challenge_id: string; options: Json }>("/api/auth/login/options", { method: "POST" });
  let cred: PublicKeyCredential;
  try {
    cred = (await navigator.credentials.get({ publicKey: requestOptions(options) })) as PublicKeyCredential;
  } catch (e) {
    throw friendly(e);
  }
  const res = await api<{ user: User }>("/api/auth/login/verify", {
    method: "POST",
    json: { challenge_id, credential: credentialJson(cred) },
  });
  return res.user;
}
