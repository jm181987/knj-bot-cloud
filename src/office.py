import sys, zipfile, io, xml.etree.ElementTree as ET
MAX=8*1024*1024
def extract(data,kind):
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        infos=z.infolist()
        if len(infos)>1500 or sum(i.file_size for i in infos)>32*1024*1024: raise ValueError("archive limit")
        def xml(name):
            i=z.getinfo(name)
            if i.file_size>MAX: raise ValueError("xml limit")
            b=z.read(i)
            if b'<!DOCTYPE' in b.upper() or b'<!ENTITY' in b.upper(): raise ValueError("unsafe XML")
            return ET.fromstring(b)
        def local(e): return e.tag.rsplit('}',1)[-1]
        if kind=='docx':
            root=xml('word/document.xml')
            return '\n'.join(''.join(e.text or '' for e in p.iter() if local(e)=='t') for p in root.iter() if local(p)=='p')[:12000]
        shared=[]
        if 'xl/sharedStrings.xml' in z.namelist():
            shared=[''.join(t.text or '' for t in e.iter() if local(t)=='t') for e in xml('xl/sharedStrings.xml') if local(e)=='si']
        out=[]
        sheets=sorted(n for n in z.namelist() if n.startswith('xl/worksheets/sheet') and n.endswith('.xml'))[:10]
        for n in sheets:
            out.append(n)
            for row in [e for e in xml(n).iter() if local(e)=='row'][:200]:
                vals=[]
                for cell in list(row)[:30]:
                    if local(cell)!='c': continue
                    v=next((e.text or '' for e in cell if local(e)=='v'),'')
                    if cell.get('t')=='s' and v.isdigit() and int(v)<len(shared): v=shared[int(v)]
                    if cell.get('t')=='inlineStr': v=''.join(e.text or '' for e in cell.iter() if local(e)=='t')
                    vals.append(cell.get('r','')+': '+v[:400])
                out.append(' | '.join(vals))
                if sum(map(len,out))>12000: return '\n'.join(out)[:12000]
        return '\n'.join(out)[:12000]
if __name__=='__main__':
    try: print(extract(sys.stdin.buffer.read(10*1024*1024+1),sys.argv[1]))
    except Exception: sys.exit(1)
