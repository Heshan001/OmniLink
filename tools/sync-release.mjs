import {readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

const dir = process.argv[2];
assert(dir, 'Pass the directory containing the four finished release files');
const read = path => readFileSync(new URL('../'+path, import.meta.url), 'utf8');
const write = (path, data) => writeFileSync(new URL('../site/'+path, import.meta.url), data);
const json = value => JSON.stringify(value, null, 2)+'\n';
const {version} = JSON.parse(read('package.json'));
assert.match(version, /^\d+\.\d+\.\d+$/);
const gradle = read('android/app/build.gradle');
const androidCode = Number(gradle.match(/versionCode\s+(\d+)/)?.[1]);
assert(Number.isSafeInteger(androidCode) && androidCode > 0);
assert.equal(gradle.match(/versionName\s+['"]([^'"]+)/)?.[1], version);
assert.equal(read('ios/Info.plist').match(/CFBundleShortVersionString<\/key>\s*<string>([^<]+)/)?.[1], version);
const names = ['OmniLink-Setup-x64.exe', 'OmniLink-Android-'+version+'.apk',
    'OmniLink-iOS-'+version+'-unsigned.ipa', 'OmniLink-Windows-x64.zip'];
const files = names.map(name => {
    const data = readFileSync(join(dir, name));
    assert(data.length > 0, name);
    const size = data.length >= 1048576 ? (data.length/1048576).toFixed(1)+' MB' : Math.ceil(data.length/1024)+' KB';
    return {name, size, hash:createHash('sha256').update(data).digest('hex')};
});
const config = JSON.parse(read('site/vercel.json'));
const redirects = names.map(name => ({
    source:'/downloads/'+name,
    destination:'https://github.com/Heshan001/OmniLink/releases/download/v'+version+'/'+name,
    permanent:false
}));
// Leave the last versioned mobile URLs working for an update already in progress.
config.redirects = redirects.concat(config.redirects.filter(r => !redirects.some(n => n.source === r.source)).slice(0,2));
config.headers = config.headers.filter(h => h.source !== '/mobile.json');
config.headers.push({source:'/mobile.json',headers:[{key:'Cache-Control',value:'no-store'}]});
function update(html){
    return html.replace(/OmniLink-Android-[\d.]+\.apk/g,names[1])
        .replace(/OmniLink-iOS-[\d.]+-unsigned\.ipa/g,names[2])
        .replace(/(v|Mobile |Windows |Version )\d+\.\d+\.\d+(?!\d| or |\? Use)/g,(_,prefix) => prefix+version);
}
let home = update(read('site/index.html'));
let docs = update(read('site/docs/index.html'));
for(const {name,size,hash} of files.slice(0,3)){
    const ext = name.split('.').pop().toUpperCase();
    home = home.replace(new RegExp(ext+' · [0-9.]+ [KM]B'),ext+' · '+size);
    const label = '<p>'+name+'</p><code class="sum">';
    docs = docs.replace(/<p>OmniLink-[^<]+<\/p><code class="sum">[a-f0-9]{64}/g,
        old => old.startsWith(label) ? label+hash : old);
    assert(home.includes('/downloads/'+name) && home.includes(ext+' · '+size));
    assert(docs.includes('/downloads/'+name) && docs.includes(label+hash));
}
write('index.html',home);
write('docs/index.html',docs);
write('vercel.json',json(config));
write('mobile.json',json({version,androidCode,android:files[1].hash,ios:files[2].hash}));
console.table(files);
