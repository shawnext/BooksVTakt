const YbrBooks = (() => {
  // The catalogue accepts the player's exact, allowlisted query only.
  // We use initUuid to open the edition. No timing data is requested.
  const pairQuery = `query AudioBookTextPair($uuid: ID!) {
  audioBook(uuid: $uuid) {
    document {
      uuid
      __typename
    }
    linkedTextbooks {
      book {
        initUuid
        __typename
      }
      document {
        uuid
        __typename
      }
      __typename
    }
    __typename
  }
}`;

  async function edition(uuid, signal) {
    const response = await fetch("/node-api/p-graphql/", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "Apollo-Require-Preflight": "true" },
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      body: JSON.stringify({
        operationName: "AudioBookTextPair",
        query: pairQuery,
        variables: { uuid }
      })
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const result = await response.json();
    if (result.errors?.length || !result.data) throw new Error("AudioBookTextPair");
    return result.data.audioBook?.linkedTextbooks?.[0]?.book?.initUuid || null;
  }

  // Only lesson-based books need the count to distinguish an introductory
  // track from the first lesson. No track times are used for alignment.
  async function trackCount(uuid, signal) {
    const url = `/node-api/p/api/v5/audiobooks/${encodeURIComponent(uuid)}/playlists.json`;
    const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(3500)]) });
    if (!response.ok) return 0;
    return (await response.json()).tracks?.length || 0;
  }

  function readerUrl(bookId) {
    return new URL(`/reader/${encodeURIComponent(bookId)}?resource=book`, location.origin).href;
  }

  return { edition, readerUrl, trackCount };
})();
