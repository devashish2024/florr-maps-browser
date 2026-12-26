"""Build-only SVG XML validation using Python's standard library."""
import json,sys,re,xml.etree.ElementTree as E
for path,text in json.load(sys.stdin):
 root=E.fromstring(text)
 if root.tag.split('}')[-1]!='svg':raise ValueError('Invalid SVG root: '+path)
 for element in root.iter():
  if element.tag.split('}')[-1] in ('script','foreignObject'):raise ValueError('Active SVG content: '+path)
  for key,value in element.attrib.items():
   if key.lower().startswith('on'):raise ValueError('SVG handler: '+path)
   if key.split('}')[-1]=='href' and value and not value.startswith('#'):raise ValueError('External SVG href: '+path)
   if any(not m.startswith('#') for m in re.findall(r'url\(\s*[\'"]?([^\s)\'"]+)',value)):raise ValueError('External SVG URL: '+path)
  if element.tag.split('}')[-1]=='style' and ('@import' in (element.text or '') or re.search(r'url\(\s*[\'"]?(?!#)',element.text or '')):raise ValueError('External SVG style: '+path)
