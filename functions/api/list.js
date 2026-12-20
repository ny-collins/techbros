function titleFromKey(key) {
  return key.replace(/\.[^.]+$/, '').replace(/_/g, ' ');
}

async function listAll(bucket) {
  const objects = [];
  let cursor;

  do {
    const page = await bucket.list({ cursor });
    objects.push(...page.objects);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);

  return objects;
}

export async function onRequestGet({ env }) {
  try {
    const objects = await listAll(env.BUCKET);

    const sidecars = new Set(objects.map(o => o.key));
    const isSidecar = (key) => key.endsWith('.cover.jpg') || key.endsWith('.thumb.webp');

    const resources = objects
      .filter(item => !isSidecar(item.key))
      .map(item => {
        const coverKey = `${item.key}.cover.jpg`;
        const thumbKey = `${item.key}.thumb.webp`;

        return {
          id: item.key,
          title: titleFromKey(item.key),
          type: determineType(item.key),
          url: `/cdn/${item.key}`,
          cover: sidecars.has(coverKey) ? `/cdn/${coverKey}` : null,
          thumb: sidecars.has(thumbKey) ? `/cdn/${thumbKey}` : null,
          size: item.size,
          date: item.uploaded,
          isCloud: true
        };
      });

    return new Response(JSON.stringify(resources), {
      headers: { "Content-Type": "application/json" },
    });
  } catch (e) {
    return new Response("Error fetching list", { status: 500 });
  }
}

function determineType(filename) {
  const name = filename.toLowerCase();
  if (name.endsWith('.pdf')) return 'pdf';
  if (name.match(/\.(mp3|wav|ogg)$/)) return 'audio';
  if (name.match(/\.(mp4|webm|ogv)$/)) return 'video';
  if (name.match(/\.(jpg|png|webp|jpeg|gif|svg)$/)) return 'image';
  if (name.match(/\.(zip|rar|7z|tar|gz)$/)) return 'archive';
  if (name.match(/\.(txt|md|html|css|js|json)$/)) return 'text';
  if (name.match(/\.(doc|docx)$/)) return 'word';
  if (name.match(/\.(ppt|pptx)$/)) return 'presentation';
  if (name.match(/\.(xls|xlsx)$/)) return 'spreadsheet';
  return 'unknown';
}
