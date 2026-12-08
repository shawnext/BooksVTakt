// These are the two read-only operations used by the player's “Читать” button.
const YbrBooks = (() => {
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
  const positionQuery = `query TextbookCfiByAudiobookPosition($audiobookDocumentUuid: String!, $textbookDocumentUuid: String!, $seconds: Int!) @bff {
  textbookCfiByAudiobookPosition(
    audiobookDocumentUuid: $audiobookDocumentUuid
    textbookDocumentUuid: $textbookDocumentUuid
    seconds: $seconds
  )
}`;

  async function json(path, signal, options) {
    const response = await fetch(path, {
      ...options,
      credentials: "same-origin",
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)])
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  }

  async function query(endpoint, operationName, query, variables, signal) {
    const result = await json(`/node-api/${endpoint}/`, signal, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Apollo-Require-Preflight": "true" },
      body: JSON.stringify({ operationName, query, variables })
    });
    if (result.errors?.length || !result.data) throw new Error(operationName);
    return result.data;
  }

  async function edition(uuid, signal) {
    const { audioBook } = await query("p-graphql", "AudioBookTextPair", pairQuery, { uuid }, signal);
    const linked = audioBook?.linkedTextbooks?.[0];
    if (!linked?.book?.initUuid || !linked.document?.uuid || !audioBook.document?.uuid) return null;
    return {
      bookId: linked.book.initUuid,
      textbookDocumentUuid: linked.document.uuid,
      audiobookDocumentUuid: audioBook.document.uuid
    };
  }

  async function chapterOffsets(uuid, signal) {
    const playlist = await json(`/node-api/p/api/v5/audiobooks/${encodeURIComponent(uuid)}/playlists.json`, signal);
    return playlist.tracks.map(track => track.duration?.offset);
  }

  async function position(edition, seconds, signal) {
    const { textbookDocumentUuid, audiobookDocumentUuid } = edition;
    const data = await query("bff-graphql-api", "TextbookCfiByAudiobookPosition", positionQuery,
      { textbookDocumentUuid, audiobookDocumentUuid, seconds }, signal);
    return data.textbookCfiByAudiobookPosition;
  }

  function readerUrl(bookId, cfi) {
    const url = new URL(`/reader/${encodeURIComponent(bookId)}`, location.origin);
    url.searchParams.set("resource", "book");
    if (cfi) {
      url.searchParams.set("from", "audio");
      url.searchParams.set("readOnlineCfi", cfi);
    }
    return url.href;
  }

  return { edition, chapterOffsets, position, readerUrl };
})();
