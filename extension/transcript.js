// The virtualized viewport receives entries for the selected conversation
// in the page's React world. Its last message ID can distinguish branches
// even when the last rendered DOM row predates their fork.
(() => {
  'use strict';
  function conversationId() {
    return /^\/(?:g\/[^/]+\/)?c\/([a-z\d_-]+)\/?$/iu.exec(location.pathname)?.[1];
  }
  let previousLink = null;
  function nextState(state) {
    return Number.isInteger(state?.idx) ? {...state, idx:state.idx+1, key:crypto.randomUUID()} : state;
  }

  // History state and router hooks belong to the page's JavaScript world.
  // Restrict requests to a message link on the displayed conversation.
  function routeMessage(event) {
    const transcript = event.target, id = event.detail;
    const chat = conversationId();
    if (!(transcript instanceof Element) || !transcript.matches('[data-thread-find-target="conversation"]') ||
        !chat || transcript.getAttribute('data-chatgpt-conversation-selection-target') !== chat ||
        typeof id !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu.test(id)) return;
    const url = new URL(location.href);
    const state = history.state;
    if (event.type !== 'gptnav:follow-message-link') {
      const link = previousLink;
      if (!link || link.id !== id || navigation.currentEntry?.key !== link.entry ||
          (url.href !== link.destination && url.href !== link.consumed)) return;
      previousLink = null;
      event.preventDefault();
      if (link.originUrl) {
        // A pending jump must not discard an existing Forward destination.
        // Restore the original entry before committing or cancelling the jump.
        history.replaceState(link.originState, '', link.originUrl);
        if (event.type === 'gptnav:commit-message-link') {
          history.pushState(nextState(link.originState), '', link.destination);
        } else {
          window.dispatchEvent(new PopStateEvent('popstate', {state:history.state}));
        }
      }
      return;
    } else {
      const originUrl = navigation.canGoForward ? url.href : null;
      url.hash = '';
      url.searchParams.set('messageId', id);
      if (url.href !== location.href) {
        if (originUrl) history.replaceState(state, '', url.href);
        else history.pushState(nextState(state), '', url.href);
      }
      const consumed = new URL(url);
      consumed.searchParams.delete('messageId');
      previousLink = {id, entry:navigation.currentEntry.key, destination:url.href, consumed:consumed.href,
        originUrl, originState:originUrl ? state : null};
    }
    event.preventDefault();
    window.dispatchEvent(new PopStateEvent('popstate', {state:history.state}));
  }
  document.addEventListener('gptnav:follow-message-link', routeMessage, true);
  document.addEventListener('gptnav:cancel-message-link', routeMessage, true);
  document.addEventListener('gptnav:commit-message-link', routeMessage, true);

  function committedViewport(fiber) {
    // A DOM node may point to either React buffer. Follow only the viewport's
    // ancestor paths from the committed root; an abandoned render is not proof.
    const ancestors = new Set(), pending = [fiber];
    let root;
    while (pending.length) {
      const node = pending.pop();
      if (!node || ancestors.has(node)) continue;
      if (ancestors.size >= 1024) return null;
      ancestors.add(node);
      if (!node.return && node.stateNode?.current) root = node.stateNode.current;
      pending.push(node.return, node.alternate);
    }
    const path = [root];
    let inspected = 0;
    while (path.length) {
      const node = path.pop();
      if (!node) continue;
      if (node === fiber || node === fiber.alternate) return node.memoizedProps;
      for (let child = node.child; child; child = child.sibling) {
        if (++inspected > 4096) return null;
        if (ancestors.has(child)) path.push(child);
      }
    }
    return null;
  }

  document.addEventListener('gptnav:read-transcript-tail', event => {
    const transcript = event.target;
    if (!(transcript instanceof Element) || !transcript.matches('[data-thread-find-target="conversation"]') ||
        transcript.closest('[hidden], [inert], [aria-hidden="true"], dialog, [role="dialog"]')) return;
    const id = conversationId();
    if (!id || transcript.getAttribute('data-chatgpt-conversation-selection-target') !== id) return;
    const row = transcript.querySelector('[data-turn-key], [data-message-author-role], [data-chatgpt-search-unit-key]');
    if (!row || row.closest('[hidden], [inert], [aria-hidden="true"], dialog, [role="dialog"]')) return;
    const key = Object.keys(row).find(prop => prop.startsWith('__reactFiber$'));
    if (!key) return;
    for (let fiber = row[key]; fiber; fiber = fiber.return) {
      const props = fiber.memoizedProps;
      if (fiber.stateNode === transcript) break;
      if (props?.conversationId !== id || !Array.isArray(props.entries) ||
          !('viewportRef' in props) || !('readingPosition' in props)) continue;
      const current = committedViewport(fiber);
      if (current?.conversationId !== id || current.isInlinePreview) return;
      const ids = current.entries?.at(-1)?.turn?.messageIds;
      const tail = Array.isArray(ids) && ids.at(-1);
      if (typeof tail === 'string' && tail) transcript.dispatchEvent(new CustomEvent('gptnav:transcript-tail', {detail:tail}));
      return;
    }
  }, true);
})();
