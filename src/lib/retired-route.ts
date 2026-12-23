// These historical Firestore APIs have no live backing store.
export function retired() {
  return Response.json(
    { error: "This endpoint has been retired. Open Zyra to continue." },
    { status: 410, headers: { "Cache-Control": "private, no-store" } },
  );
}
