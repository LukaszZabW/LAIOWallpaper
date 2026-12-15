import struct,sys,io
def read_mips(path):
    b=open(path,'rb').read(); i=46
    tag=b[i:i+8]; i+=9; n=struct.unpack('<I',b[i:i+4])[0]; i+=4
    ff=struct.unpack('<i',b[i:i+4])[0]; i+=4
    if tag==b'TEXB0004': i+=4
    mips=struct.unpack('<I',b[i:i+4])[0]; i+=4; out=[]
    for m in range(mips):
        w,h,comp,usz,sz=struct.unpack('<5I',b[i:i+20]); i+=20; out.append((w,h,b[i:i+sz])); i+=sz
    return b[:46],ff,out
if __name__=='__main__':
    hdr,ff,m=read_mips(sys.argv[1])
    for k,(w,h,d) in enumerate(m): print(k,w,h,len(d),d[:4])
    open(sys.argv[2],'wb').write(m[0][2])

def write_tex(hdr46, ff, mips, path, tag=b'TEXB0003'):
    out=bytearray(hdr46)+tag+b'\x00'+struct.pack('<Ii',1,ff)+struct.pack('<I',len(mips))
    for w,h,d in mips: out+=struct.pack('<5I',w,h,0,0,len(d))+d
    open(path,'wb').write(out)
