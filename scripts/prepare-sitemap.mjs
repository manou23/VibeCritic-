import fs from 'node:fs/promises';
import path from 'node:path';

const dist = path.resolve('dist');
const indexPath = path.join(dist, 'sitemap-index.xml');
const indexXml = await fs.readFile(indexPath, 'utf8');
const sitemapPaths = [...indexXml.matchAll(/<loc>([^<]+)<\/loc>/g)]
  .map((match) => new URL(match[1].trim()));

if (!/<sitemapindex\b/i.test(indexXml) || sitemapPaths.length !== 1) {
  throw new Error(
    'Expected exactly one generated child sitemap before creating the flat sitemap.xml compatibility file.',
  );
}

const childUrl = sitemapPaths[0];
const expectedOrigin = new URL(process.env.PUBLIC_SITE_URL || 'https://vibecritic.pages.dev').origin;
if (childUrl.origin !== expectedOrigin) {
  throw new Error('Generated child sitemap uses an unexpected origin: ' + childUrl.origin);
}

const childPath = decodeURIComponent(childUrl.pathname.replace(/^\/+/, ''));
const childFile = path.resolve(dist, childPath);
if (!childFile.startsWith(dist + path.sep)) {
  throw new Error('Generated child sitemap resolves outside the dist directory.');
}

let childXml = await fs.readFile(childFile, 'utf8');
if (!/<urlset\b/i.test(childXml) || !/<loc>[^<]+<\/loc>/.test(childXml)) {
  throw new Error('Generated child sitemap is not a non-empty URL set.');
}

// Remove pages that explicitly declare noindex from both sitemap variants.
// This keeps preview/limited-evidence articles accessible without advertising
// them to search engines as indexable URLs.
const urlEntries = [...childXml.matchAll(/<url\b[^>]*>[\s\S]*?<\/url>/gi)].map((match) => match[0]);
if (urlEntries.length) {
  const keptEntries = [];
  let removedNoindex = 0;

  for (const entry of urlEntries) {
    const locMatch = entry.match(/<loc>([^<]+)<\/loc>/i);
    if (!locMatch) {
      keptEntries.push(entry);
      continue;
    }

    const pageUrl = new URL(locMatch[1].trim().replace(/&amp;/g, '&'));
    const relativePagePath = decodeURIComponent(pageUrl.pathname.replace(/^\/+/, ''));
    const pageFile = path.resolve(dist, relativePagePath, 'index.html');

    if (!pageFile.startsWith(dist + path.sep)) {
      keptEntries.push(entry);
      continue;
    }

    let pageHtml = '';
    try {
      pageHtml = await fs.readFile(pageFile, 'utf8');
    } catch {
      keptEntries.push(entry);
      continue;
    }

    const robotsTag = pageHtml.match(/<meta\b[^>]*\bname=["']robots["'][^>]*>/i)?.[0] || '';
    const robotsContent = robotsTag.match(/\bcontent=["']([^"']*)["']/i)?.[1] || '';
    if (/\bnoindex\b/i.test(robotsContent)) {
      removedNoindex += 1;
      continue;
    }

    keptEntries.push(entry);
  }

  if (removedNoindex > 0) {
    const urlsetOpen = childXml.match(/<urlset\b[^>]*>/i)?.[0] || '<urlset>';
    const urlsetClose = '</urlset>';
    childXml = childXml.replace(/<urlset\b[^>]*>[\s\S]*?<\/urlset>/i, urlsetOpen + keptEntries.join('') + urlsetClose);
    await fs.writeFile(childFile, childXml, 'utf8');
  }

  console.log('Removed ' + removedNoindex + ' noindex page(s) from the generated sitemap.');
}

await fs.writeFile(path.join(dist, 'sitemap.xml'), childXml, 'utf8');
console.log('Created flat sitemap.xml from ' + path.basename(childFile) + '.');
