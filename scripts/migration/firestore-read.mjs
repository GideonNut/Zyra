// Phase 3B. Fixed read-only REST operations, no database writes or local exports.
import { cert } from "firebase-admin/app";
export async function reader() {
  const {
    FIREBASE_PROJECT_ID: project,
    FIREBASE_PRIVATE_KEY: secret,
    FIREBASE_CLIENT_EMAIL: email,
  } = process.env;
  if (!project || !secret || !email)
    throw Error("Missing Firebase configuration");
  const credential = cert({
    projectId: project,
    privateKey: secret.replace(/\\n/g, "\n"),
    clientEmail: email,
  });
  const { access_token } = await credential.getAccessToken();
  const url =
    "https://firestore.googleapis.com/v1/projects/" +
    encodeURIComponent(project) +
    "/databases/(default)/documents:";
  const post = async (op, body) => {
    const r = await fetch(url + op, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(60000),
      headers: {
        authorization: "Bearer " + access_token,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
    if (!r.ok) throw new Error("Read failed " + op + " " + r.status);
    return r.json();
  };
  const root = await post("listCollectionIds", { pageSize: 100 });
  if (root.nextPageToken) throw Error("Unexpected collection count");
  let readTime;
  const count = async (name, nested = false) => {
    const res = await post("runAggregationQuery", {
      readTime,
      structuredAggregationQuery: {
        structuredQuery: {
          from: [{ collectionId: name, allDescendants: nested }],
        },
        aggregations: [{ alias: "total", count: {} }],
      },
    });
    readTime ??= res[0].readTime;
    return Number(res[0].result.aggregateFields.total.integerValue);
  };
  const read = async (name, fields, nested = false) => {
    const res = await post("runQuery", {
      readTime,
      structuredQuery: {
        from: [{ collectionId: name, allDescendants: nested }],
        select: { fields: fields.map((fieldPath) => ({ fieldPath })) },
      },
    });
    return res
      .filter((r) => r.document)
      .map(({ document: d }) => ({
        id: d.name.split("/").at(-1),
        created: d.createTime,
        ...decode({ mapValue: { fields: d.fields } }),
      }));
  };
  await count("brands");
  return { names: root.collectionIds, count, read, readTime };
}
function decode(value) {
  if (value.mapValue)
    return Object.fromEntries(
      Object.entries(value.mapValue.fields ?? {}).map(([k, v]) => [
        k,
        decode(v),
      ]),
    );
  if (value.arrayValue) return (value.arrayValue.values ?? []).map(decode);
  return Object.values(value)[0];
}
