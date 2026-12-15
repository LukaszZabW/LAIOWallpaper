import struct,sys,os
def rd(f):
    n=struct.unpack('<I',f.read(4))[0]; return f.read(n).decode('utf8','replace')
def unpack(pkg,out):
    with open(pkg,'rb') as f:
        ver=rd(f); cnt=struct.unpack('<I',f.read(4))[0]; ents=[]
        for _ in range(cnt):
            name=rd(f); off,size=struct.unpack('<II',f.read(8)); ents.append((name,off,size))
        base=f.tell(); print(ver,cnt)
        for name,off,size in ents:
            f.seek(base+off); p=os.path.join(out,name); os.makedirs(os.path.dirname(p),exist_ok=True)
            open(p,'wb').write(f.read(size)); print(size,name.encode("ascii","replace").decode())
def pack(src,pkg,ver='PKGV0001'):
    files=[]
    for r,_,fs in os.walk(src):
        for x in fs: files.append(os.path.relpath(os.path.join(r,x),src).replace('\\','/'))
    files.sort(); hdr=b''; data=b''
    def s(t): b=t.encode(); return struct.pack('<I',len(b))+b
    hdr+=s(ver)+struct.pack('<I',len(files))
    for n in files:
        b=open(os.path.join(src,n),'rb').read(); hdr+=s(n)+struct.pack('<II',len(data),len(b)); data+=b
    open(pkg,'wb').write(hdr+data); print('packed',len(files))
if __name__=='__main__':
    {'unpack':unpack,'pack':pack}[sys.argv[1]](*sys.argv[2:])
