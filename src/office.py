import sys, zipfile, io, json, re, posixpath, xml.etree.ElementTree as ET
try:
    import resource
    resource.setrlimit(resource.RLIMIT_AS, (256*1024*1024, 256*1024*1024))
    resource.setrlimit(resource.RLIMIT_CPU, (9, 10))
except (ImportError, ValueError, OSError):
    pass
MAX=8*1024*1024
LIMIT=24000
def local(e): return e.tag.rsplit('}',1)[-1]
def extract_document(data,kind):
    if len(data)>10*1024*1024: raise ValueError("file limit")
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        infos=z.infolist()
        if len(infos)>1500 or sum(i.file_size for i in infos)>32*1024*1024 or len({i.filename for i in infos})!=len(infos): raise ValueError("archive limit")
        names=set(z.namelist())
        def xml(name):
            i=z.getinfo(name)
            if i.file_size>MAX: raise ValueError("xml limit")
            b=z.read(i)
            if b'<!DOCTYPE' in b.upper() or b'<!ENTITY' in b.upper() or b'\x00' in b: raise ValueError("unsafe XML")
            return ET.fromstring(b)
        def itertext(e,field='t'): return ''.join(t.text or '' for t in e.iter() if local(t)==field)
        lines=[]; used=0; partial=False
        def append(line):
            nonlocal used, partial
            line=str(line).strip()
            if not line: return True
            room=LIMIT-used
            if len(line)+1>room:
                if room>0: lines.append(line[:room])
                used=LIMIT; partial=True; return False
            lines.append(line); used+=len(line)+1; return True
        if kind=='docx':
            root=xml('word/document.xml')
            if local(root)!='document': raise ValueError("no document")
            body=next((e for e in root if local(e)=='body'),root)
            for block in body:
                if local(block)=='p':
                    if not append(itertext(block)): break
                elif local(block)=='tbl':
                    for row in block:
                        if local(row)=='tr':
                            cells=[' '.join(itertext(p) for p in cell.iter() if local(p)=='p') for cell in row if local(cell)=='tc']
                            if not append(' | '.join(cells)): break
                    if used>=LIMIT: break
            scope='Word: texto y tablas del cuerpo principal; no incluye OCR de imágenes incrustadas.'
        elif kind=='pptx':
            slides=sorted((n for n in names if re.fullmatch(r'ppt/slides/slide\d+\.xml',n)),key=lambda s:int(re.search(r'(\d+)\.xml$',s).group(1)))
            if not slides: raise ValueError("no slides")
            partial=len(slides)>20
            for idx,n in enumerate(slides[:20],1):
                if not append('[Diapositiva '+str(idx)+']'): break
                for p in xml(n).iter():
                    if local(p)=='p' and not append(itertext(p)): break
                if used>=LIMIT: break
            scope='PowerPoint: texto de hasta 20 diapositivas, de '+str(len(slides))+'; no interpreta imágenes, gráficos ni notas.'
        elif kind=='xlsx':
            shared=[]
            if 'xl/sharedStrings.xml' in names: shared=[itertext(e) for e in xml('xl/sharedStrings.xml') if local(e)=='si']
            sheets=[]
            if 'xl/workbook.xml' in names and 'xl/_rels/workbook.xml.rels' in names:
                rels={}
                for r in xml('xl/_rels/workbook.xml.rels'):
                    target=r.get('Target','')
                    if r.get('TargetMode')=='External': continue
                    path=posixpath.normpath(target.lstrip('/') if target.startswith('/') else posixpath.join('xl',target))
                    if path.startswith('xl/worksheets/') and path in names: rels[r.get('Id')]=path
                for s in xml('xl/workbook.xml').iter():
                    if local(s)!='sheet': continue
                    rid=next((v for k,v in s.attrib.items() if k.endswith('}id')),None)
                    if rid in rels: sheets.append((s.get('name','Hoja'),rels[rid]))
            if not sheets:
                sheets=[(n,n) for n in sorted(names) if re.fullmatch(r'xl/worksheets/sheet\d+\.xml',n)]
            if not sheets: raise ValueError("no sheets")
            partial=len(sheets)>10
            for name,n in sheets[:10]:
                if not append('[Hoja: '+name+']'): break
                rows=[e for e in xml(n).iter() if local(e)=='row']
                if len(rows)>200: partial=True
                for row in rows[:200]:
                    cells=[cell for cell in row if local(cell)=='c']
                    if len(cells)>30: partial=True
                    vals=[]
                    for cell in cells[:30]:
                        v=next((e.text or '' for e in cell if local(e)=='v'),'')
                        if cell.get('t')=='s' and v.isdigit() and int(v)<len(shared): v=shared[int(v)]
                        if cell.get('t')=='inlineStr': v=itertext(cell)
                        if not v and any(local(e)=='f' for e in cell): v='[fórmula sin resultado guardado]'
                        if len(v)>400: partial=True
                        if v: vals.append(cell.get('r','')+': '+v[:400])
                    if not append(' | '.join(vals)): break
                if used>=LIMIT: break
            scope='Excel: hasta 10 de '+str(len(sheets))+' hojas, 200 filas y 30 celdas por fila; valores guardados, sin recalcular fórmulas ni interpretar gráficos.'
        else: raise ValueError("unsupported Office type")
        if used>=LIMIT: partial=True
        if not any(line.strip() and not (line.startswith('[Hoja: ') or line.startswith('[Diapositiva ')) for line in lines): raise ValueError('no document text')
        return {'text':'\n'.join(lines)[:LIMIT],'scope':scope+(' Lectura parcial.' if partial else ''),'partial':partial}
def extract(data,kind): return extract_document(data,kind)['text'][:12000]
if __name__=='__main__':
    try:
        data=sys.stdin.buffer.read(10*1024*1024+1)
        if len(sys.argv)>2 and sys.argv[2]=='--json': print(json.dumps(extract_document(data,sys.argv[1]),ensure_ascii=False))
        else: print(extract(data,sys.argv[1]))
    except Exception: sys.exit(1)
