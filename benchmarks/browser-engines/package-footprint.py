"""
Installed size of a package set and everything it depends on, from a dpkg
status file, and the part beyond a Debian required/important base.

  python3 package-footprint.py ~/.local/cueloop-wpe-runtime/rootfs/var/lib/dpkg/status libwpewebkit-2.0-1,bubblewrap,xdg-dbus-proxy,fontconfig,fonts-dejavu-core,libjson-glib-1.0-0,libcairo2,libpng16-16t64
  python3 package-footprint.py /var/lib/dpkg/status google-chrome-stable
"""
import re,sys
def parse(path):
    pk={}
    for block in open(path,encoding='utf-8',errors='replace').read().split('\n\n'):
        f={};key=None
        for line in block.split('\n'):
            if line.startswith(' ') and key: f[key]+=line; continue
            if ':' in line: key,v=line.split(':',1); f[key]=v.strip()
        if 'Package' in f and ' ok installed' in f.get('Status',''):
            pk[f['Package'].split(':')[0]]=f
    return pk
def closure(pk,roots):
    seen=set();todo=list(roots)
    provides={}
    for n,f in pk.items():
        for p in f.get('Provides','').split(','):
            p=p.strip().split(' ')[0]
            if p: provides.setdefault(p,n)
    while todo:
        n=todo.pop()
        n=n if n in pk else provides.get(n)
        if not n or n in seen: continue
        seen.add(n)
        for field in ('Depends','Pre-Depends'):
            for alt in pk[n].get(field,'').split(','):
                for a in alt.split('|'):
                    a=re.sub(r'\(.*?\)|:any|:\w+','',a).strip()
                    if a and (a in pk or a in provides): todo.append(a); break
    return seen
pk=parse(sys.argv[1]); roots=sys.argv[2].split(',')
base=set(n for n,f in pk.items() if f.get('Priority') in ('required','important') or f.get('Essential')=='yes')
c=closure(pk,roots)
tot=sum(int(pk[n].get('Installed-Size','0')) for n in c)
extra=c-closure(pk,list(base))
ext=sum(int(pk[n].get('Installed-Size','0')) for n in extra)
print(f"closure {len(c)} pkgs {tot/1024:.0f} MiB; beyond required/important base {len(extra)} pkgs {ext/1024:.0f} MiB")
top=sorted(extra,key=lambda n:-int(pk[n].get('Installed-Size','0')))[:8]
print(' top:',', '.join(f"{n} {int(pk[n]['Installed-Size'])/1024:.0f}" for n in top))
