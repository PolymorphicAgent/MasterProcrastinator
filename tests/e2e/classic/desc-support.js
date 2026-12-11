// Shared by the description specs (B2, B6, untrusted-desc): the shape check of a description's DOM. Not a spec itself.
//
// What classic's renderDescription (js/untrusted.js) may put in a description: the elements below, and attributes only on <a>
// (href, target, rel). The check runs in the page and is about the DOM's shape: it never reads a flag that the CSP keeps unset anyway.

export const ALLOWED_ELEMENTS = ['a', 'b', 'i', 'code', 'h1', 'h2', 'h3', 'blockquote', 'ul', 'li', 'br'];

/**
 * Runs in the page (pass it to `locator.evaluate` or `page.evaluate`), so it can see nothing of this module. Its argument is
 * either an element or a document fragment (checked as it is), or `{ corpus: [text, ...] }`: each text goes through classic's
 * renderDescription and the HTML it gives is parsed into an inert <template> (nothing in it loads or runs) and checked.
 * Returns the problems found, as strings: an element outside the allowed list, an attribute on an element that isn't an <a>, an <a>
 * without exactly href, target="_blank" and rel="noopener noreferrer", an href that isn't an http or https URL. An empty list is a pass.
 */
export function descShapeProblems(input) {
  const allowed = ['a', 'b', 'i', 'code', 'h1', 'h2', 'h3', 'blockquote', 'ul', 'li', 'br']; // ALLOWED_ELEMENTS
  const check = (root, label) => {
    const problems = [];
    for (const el of root.querySelectorAll('*')) {
      const name = el.localName;
      if (!allowed.includes(name)) {
        problems.push(`${label}the element <${name}>`);
        continue;
      }
      const attrs = [...el.attributes].map((a) => a.name).sort();
      if (name !== 'a') {
        if (attrs.length) problems.push(`${label}attributes ${attrs.join()} on <${name}>`);
        continue;
      }
      if (attrs.join() !== 'href,rel,target') problems.push(`${label}an <a> with the attributes ${attrs.join()}`);
      if (el.getAttribute('target') !== '_blank') problems.push(`${label}an <a> with target ${el.getAttribute('target')}`);
      if (el.getAttribute('rel') !== 'noopener noreferrer') problems.push(`${label}an <a> with rel ${el.getAttribute('rel')}`);
      let protocol = '';
      try {
        protocol = new URL(el.getAttribute('href')).protocol;
      } catch (err) {
        protocol = 'not a URL';
      }
      if (protocol !== 'http:' && protocol !== 'https:') problems.push(`${label}an href that is ${protocol}: ${el.getAttribute('href')}`);
    }
    return problems;
  };
  if (input && Array.isArray(input.corpus)) {
    const problems = [];
    for (const text of input.corpus) {
      const template = document.createElement('template');
      template.innerHTML = renderDescription(text);
      problems.push(...check(template.content, `${JSON.stringify(text).slice(0, 60)}: `));
    }
    return problems;
  }
  return check(input, '');
}
