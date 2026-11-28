(() => {
  'use strict';

  const instructions = Object.freeze({
    opposite_side: 'Photograph the opposite side of the same item.',
    manufacturer_label: 'Photograph the manufacturer label so its text is readable.',
    whole_item: 'Photograph the entire item on its own.',
    material_markings: 'Photograph any material markings so they are readable.',
    model_number: 'Take a close-up of the model number on the item.',
    barcode: 'Take a clear photo of the barcode and its printed digits.',
    connection_ports: 'Photograph the side with the connection ports.',
    dimensions: 'Photograph the item beside a ruler or tape measure.',
    better_lighting: 'Retake the photo in even light with the item in focus.',
    closer_photo: 'Move closer and photograph the item in focus.',
  });
  const outcomes = Object.freeze({
    valuation_pending: 'Identification review is complete. Valuation is pending. You can continue scanning.',
    weight_needed: 'A weight range or scale reading can help estimate your offer. Use one only if available.',
    keep_private: 'Keep this item in your private inventory. Continue scanning when you are ready.',
    do_not_move: 'Leave the material in place and keep it separate from the pickup area.',
    contact_support: 'Open your collection and use Collection support if you still need help.',
  });
  const statuses = Object.freeze({
    queued: 'Review queued', running: 'Analyzing', needs_photo: 'Additional information needed',
    exception: 'Manual review needed', complete: 'Decision available', submitted: 'Review requested',
    in_review: 'Review in progress', resolved: 'Decision available',
  });

  function unreadNotice(rows) {
    const count = rows.filter((entry) => entry.unread).length;
    return count ? `${count} unread ${count === 1 ? 'update' : 'updates'}` : '';
  }

  async function request(token, path, body) {
    const response = await fetch(`/api/resident?resource=activity${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) throw new Error('Review updates are temporarily unavailable.');
    return response.json();
  }

  function render(root, rows, token, refresh) {
    root.replaceChildren();
    if (!rows.length) {
      root.textContent = 'No review or support updates yet.';
      return;
    }
    for (const entry of rows) {
      const article = document.createElement('article');
      article.className = 'review-activity';
      const title = document.createElement('strong');
      const label = entry.kind === 'secondary' ? 'Asset review' : entry.kind === 'handling_review' ? 'Specialist handling' : 'Collection support';
      title.textContent = `${label} · ${statuses[entry.status] || 'Review in progress'}${entry.unread ? ' · New' : ''}`;
      const detail = document.createElement('p');
      const guidance = Object.hasOwn(instructions, entry.instruction) ? instructions[entry.instruction] : '';
      detail.textContent = guidance || (Object.hasOwn(outcomes, entry.outcome) ? outcomes[entry.outcome] : '')
        || (entry.status === 'resolved' ? 'Watchtower closed this request. Use collection support if the issue continues.'
          : entry.status === 'exception' ? 'Keep this item out of your pickup area while Watchtower reviews it.'
            : entry.status === 'queued' && entry.kind === 'secondary' ? 'Your photos are saved for review.' : '');
      const time = document.createElement('time');
      time.dateTime = entry.changed;
      time.textContent = new Date(entry.changed).toLocaleString();
      article.append(title);
      if (entry.asset_label) {
        const asset = document.createElement('p');
        asset.textContent = entry.asset_label;
        article.append(asset);
      }
      article.append(detail, time);
      if (entry.status === 'needs_photo' && guidance) {
        const link = document.createElement('a');
        const query = new URLSearchParams({ review: entry.capture_id, collection: entry.collection_id });
        link.href = `/scanner.html?${query}`;
        link.textContent = 'Take requested photo';
        article.append(link);
      }
      if (entry.unread) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = 'Mark read';
        button.addEventListener('click', async () => {
          button.disabled = true;
          try {
            await request(token, '', { id: entry.id, kind: entry.kind, revision: entry.revision });
            await refresh();
          } catch (error) {
            detail.textContent = error.message;
          } finally {
            button.disabled = false;
          }
        });
        article.append(button);
      }
      root.append(article);
    }
  }

  window.WatchtowerResidentActivity = { instructions, request, render, unreadNotice };
})();
