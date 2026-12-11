import test from 'node:test';
import assert from 'node:assert/strict';
import { renderCategoryNavigation } from '../src/lib/category-ui.js';
import { categoryArtifactIds, addCategoryArtifacts, removeCategoryArtifacts } from '../src/client/categories.js';

test('category navigation is private to signed-in users and escapes its initial context', () => {
  const view = { currentPath:'/?categoryId=research', raw:key=>key, text:key=>key, href:value=>value };
  assert.equal(renderCategoryNavigation({user:null,view}), '');
  const html = renderCategoryNavigation({user:{id:'user"<script>'},view});
  assert.match(html, /data-category-selected="research"/);
  assert.match(html, /data-category-user="user&quot;&lt;script&gt;"/);
  assert.match(html, /href="\/categories"/);
  assert.doesNotMatch(html, /<script>/);
});

test('drag selection ignores malformed entries, deduplicates and bounds batch size', () => {
  assert.deepEqual(categoryArtifactIds(null), []);
  assert.deepEqual(categoryArtifactIds(['a','a',null,1,'','b']), ['a','b']);
  assert.equal(categoryArtifactIds(Array.from({length:150},(_,i)=>String(i))).length,100);
});

test('adding category memberships preserves existing memberships and offers undo only for new additions', async () => {
  const calls = [];
  const fetcher = async (url, options) => { calls.push({url,options}); return {ok:true,json:async()=>({changed:url.endsWith('/new')})}; };
  const result = await addCategoryArtifacts(fetcher,'team/category',['old','new','new']);
  assert.deepEqual(result, {added:['new'],failed:[]});
  assert.equal(calls.length,2);
  assert.ok(calls.every(({url,options})=>url.startsWith('/api/categories/team%2Fcategory/artifacts/')&&options.method==='PUT'&&options.credentials==='same-origin'));
});

test('failed category additions preserve successful additions and never remove anything', async () => {
  const result = await addCategoryArtifacts(async url => {
    if (url.endsWith('/denied')) return {ok:false};
    if (url.endsWith('/network')) throw new Error('network');
    return {ok:true,json:async()=>({changed:true})};
  },'c',['ok','denied','network']);
  assert.deepEqual(result,{added:['ok'],failed:['denied','network']});
});

test('older membership responses do not offer destructive undo', async () => {
  const result = await addCategoryArtifacts(async()=>({ok:true,json:async()=>({present:true})}),'c',['a']);
  assert.deepEqual(result,{added:[],failed:[]});
});

test('removing category memberships reports only real removals and keeps successes on failure', async () => {
  const calls = [];
  const result = await removeCategoryArtifacts(async (url, options) => {
    calls.push({url,options});
    if (url.endsWith('/denied')) return {ok:false};
    if (url.endsWith('/network')) throw new Error('network');
    return {ok:true,json:async()=>({changed:!url.endsWith('/absent')})};
  },'team/category',['in','absent','denied','network','in']);
  assert.deepEqual(result,{removed:['in'],failed:['denied','network']});
  assert.equal(calls.length,4);
  assert.ok(calls.every(({url,options})=>url.startsWith('/api/categories/team%2Fcategory/artifacts/')&&options.method==='DELETE'&&options.credentials==='same-origin'));
});

function fakeNode(tag = 'div') {
  return { tagName: tag.toUpperCase(), dataset: {}, children: [], attributes: {}, listeners: {}, hidden: false,
    append(...nodes) { for (const node of nodes) { node.parentElement = this; this.children.push(node); } },
    setAttribute(name, value) { this.attributes[name] = value; }, removeAttribute(name) { delete this.attributes[name]; },
    addEventListener(name, handler) { this.listeners[name] = handler; },
    classList: { add() {}, remove() {} }
  };
}
function navigationFixture(selected = '') {
  const makeNavigation = () => {
    const navigation = fakeNode('details');
    navigation.dataset = { categoryUser: 'u', categoryMessages: JSON.stringify({personal:'Personal',teams:'Teams',added:'Added {count} to {name}',undone:'Undone',choose:'Add',saving:'Saving',remove:'Remove',removeFrom:'Remove from {name}',removed:'Removed {count} from {name}',removalUndone:'Removal undone',moved:'Moved {count} to {name}',copied:'Copied {count} to {name}',moveHint:'Move to {name} · hold {key} to copy',copyHint:'Copy to {name} · hold {key} to move',copyOnlyHint:'Copy to {name}',changeUndone:'Change undone',alreadyIncluded:'Already in {name}',error:'Could not save'}), categoryHome:'/', categorySelected:selected };
    navigation.fields = { '[data-category-tree]':fakeNode(), '[data-category-nav-status]':fakeNode('p'), '[data-category-undo]':fakeNode('button') };
    navigation.querySelector = selector => navigation.fields[selector];
    return navigation;
  };
  const navigations = [makeNavigation(), makeNavigation()];
  const row = fakeNode('article'); row.dataset.categoryArtifactId = 'a';
  const document = { location:{href:'https://example.test/'}, createElement:fakeNode, querySelectorAll:selector => selector === '[data-category-navigation]' ? navigations : selector === '[data-category-artifact-id]' ? [row] : [] };
  return {document,navigations,row};
}

test('desktop and mobile trees hydrate once and share addition and undo state', async () => {
  const { enhanceCategoryNavigation } = await import('../src/client/categories.js');
  const {document,navigations,row} = navigationFixture();
  const calls=[];
  await enhanceCategoryNavigation(document, async (url, options) => {
    calls.push({url,options});
    return {ok:true,json:async()=>url==='/api/categories'?{categories:[{id:'c',name:'Research',scope:'personal'}]}:{changed:true}};
  }, null);
  assert.equal(calls.length,1);
  for (const nav of navigations) assert.equal(nav.fields['[data-category-tree]'].children[0].children[1].textContent,'Research');
  assert.equal(row.children.length,1,'fallback select is only installed once');
  const select=row.children[0].children[1];select.value='c';await select.listeners.change();
  for (const nav of navigations) {
    assert.equal(nav.fields['[data-category-nav-status]'].textContent,'Added 1 to Research');
    assert.equal(nav.fields['[data-category-undo]'].hidden,false);
  }
  await navigations[1].fields['[data-category-undo]'].listeners.click();
  assert.equal(calls.filter(call=>call.options?.method==='DELETE').length,1);
  for (const nav of navigations) assert.equal(nav.fields['[data-category-undo]'].hidden,true);
});

test('a category-filtered list removes rows from that category and undo restores them', async () => {
  const { enhanceCategoryNavigation } = await import('../src/client/categories.js');
  const {document,navigations,row} = navigationFixture('c');
  const calls=[];
  await enhanceCategoryNavigation(document, async (url, options) => {
    calls.push({url,options});
    return {ok:true,json:async()=>url==='/api/categories'?{categories:[{id:'c',name:'Research',scope:'personal'}]}:{changed:true}};
  }, null);
  const button=row.children.find(child=>child.className?.includes('category-quick-remove'));
  assert.equal(button.textContent,'Remove');
  assert.equal(button.attributes['aria-label'],'Remove from Research');
  await button.listeners.click();
  assert.deepEqual(calls.slice(1).map(call=>[call.url,call.options.method]),[['/api/categories/c/artifacts/a','DELETE']]);
  assert.equal(row.hidden,true);
  for (const nav of navigations) {
    assert.equal(nav.fields['[data-category-nav-status]'].textContent,'Removed 1 from Research');
    assert.equal(nav.fields['[data-category-undo]'].hidden,false);
  }
  await navigations[0].fields['[data-category-undo]'].listeners.click();
  assert.deepEqual(calls.at(-1).options.method,'PUT');
  assert.equal(row.hidden,false);
  for (const nav of navigations) {
    assert.equal(nav.fields['[data-category-nav-status]'].textContent,'Removal undone');
    assert.equal(nav.fields['[data-category-undo]'].hidden,true);
  }
});

test('an unfiltered list offers no category removal', async () => {
  const { enhanceCategoryNavigation } = await import('../src/client/categories.js');
  const {document,row} = navigationFixture();
  await enhanceCategoryNavigation(document, async () => ({ok:true,json:async()=>({categories:[{id:'c',name:'Research',scope:'personal'}]})}), null);
  assert.ok(!row.children.some(child=>child.className?.includes('category-quick-remove')));
});

test('blocked browser storage does not prevent category navigation', async (t) => {
  const { enhanceCategoryNavigation } = await import('../src/client/categories.js');
  const previous=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,get(){throw new Error('Blocked');}});
  t.after(()=>previous?Object.defineProperty(globalThis,'localStorage',previous):delete globalThis.localStorage);
  const {document,navigations}=navigationFixture();
  await enhanceCategoryNavigation(document,async()=>({ok:true,json:async()=>({categories:[]})}));
  assert.ok(navigations.every(nav=>nav.fields['[data-category-tree]'].children.length>0));
});

test('the 101st selected artifact is rejected with an explicit limit message', async () => {
  const { enhanceCategoryNavigation } = await import('../src/client/categories.js');
  const fixture=navigationFixture();
  const checkboxes=Array.from({length:101},(_,index)=>Object.assign(fakeNode('input'),{checked:index<100}));
  for (const nav of fixture.navigations) {
    const messages=JSON.parse(nav.dataset.categoryMessages);messages.selectionLimit='Select up to 100 artifacts.';nav.dataset.categoryMessages=JSON.stringify(messages);
  }
  const previous=fixture.document.querySelectorAll;
  fixture.document.querySelectorAll=selector=>selector==='[data-category-selected-artifact]'?checkboxes:selector==='[data-category-selected-artifact]:checked'?checkboxes.filter(input=>input.checked):previous(selector);
  await enhanceCategoryNavigation(fixture.document,async()=>({ok:true,json:async()=>({categories:[]})}),null);
  checkboxes[100].checked=true;checkboxes[100].listeners.change();
  assert.equal(checkboxes[100].checked,false);
  assert.equal(checkboxes.filter(input=>input.checked).length,100);
  for (const nav of fixture.navigations) assert.equal(nav.fields['[data-category-nav-status]'].textContent,'Select up to 100 artifacts.');
});

test('nested categories display full paths and exclude self, descendants and other scopes as parents', async () => {
  const client = await import('../src/client/categories.js');
  const server = await import('../src/lib/category-ui.js');
  const categories = [
    {id:'root',name:'Research',scope:'personal',parentId:null},
    {id:'child',name:'Sources',scope:'personal',parentId:'root'},
    {id:'leaf',name:'Notes',scope:'personal',parentId:'child'},
    {id:'other',name:'Projects',scope:'personal',parentId:null},
    {id:'team',name:'Work',scope:'team',teamId:'t',parentId:null},
    {id:'another-team',name:'Other team',scope:'team',teamId:'t2',parentId:null}
  ];
  assert.equal(client.categoryPathLabel(categories[2],categories),'Research / Sources / Notes');
  assert.equal(server.categoryPathLabel(categories[2],categories),'Research / Sources / Notes');
  assert.deepEqual(client.categoryParentCandidates(categories,categories[0]).map(item=>item.id),['other']);
  assert.deepEqual(client.categoryParentCandidates(categories,categories[1]).map(item=>item.id),['root','other']);
  assert.deepEqual(client.categoryParentCandidates(categories,{scope:'team',teamId:'t'}).map(item=>item.id),['team']);
});

test('nested sidebar renders parents and children in both menus, opens selected ancestors and uses full quick-add paths', async () => {
  const { enhanceCategoryNavigation } = await import('../src/client/categories.js');
  const {document,navigations,row}=navigationFixture();
  for (const nav of navigations) nav.dataset.categorySelected='leaf';
  const categories=[{id:'root',name:'Research',scope:'personal',parentId:null},{id:'child',name:'Sources',scope:'personal',parentId:'root'},{id:'leaf',name:'Notes',scope:'personal',parentId:'child'}];
  const storage={getItem:()=>JSON.stringify({root:false,'category:root':false,'category:child':false}),setItem(){}};
  await enhanceCategoryNavigation(document,async()=>({ok:true,json:async()=>({categories})}),storage);
  for (const nav of navigations) {
    assert.equal(nav.open,true);
    const group=nav.fields['[data-category-tree]'].children[0];
    const root=group.children[1];
    const child=root.children[1];
    const leaf=child.children[1];
    assert.equal(root.className,'category-tree-node');
    assert.equal(child.className,'category-tree-node');
    assert.equal(root.open,true);
    assert.equal(child.open,true);
    assert.equal(leaf.attributes['aria-current'],'page');
  }
  assert.equal(row.children[0].children[1].children[3].textContent,'Research / Sources / Notes');
});

test('manager parent fields escape source data and omit cyclic parent choices', async () => {
  const {renderCategoriesBody}=await import('../src/lib/category-ui.js');
  const view={text:key=>key,attr:key=>key,raw:key=>key,href:value=>value};
  const categories=[{id:'a',name:'Root<script>',scope:'personal',parentId:null,artifactCount:0},{id:'b',name:'Child',scope:'personal',parentId:'a',artifactCount:0}];
  const html=renderCategoriesBody({categories,teams:[],artifact:null,view,user:{id:'u',role:'admin'}});
  assert.match(html,/name="parentId"/);
  assert.match(html,/data-category-parent/);
  const rootSection=html.split('data-category-id="a"')[1].split('</section>')[0];
  assert.doesNotMatch(rootSection,/<option value="[ab]"/);
  assert.doesNotMatch(html,/<script>/);
  const encoded=html.match(/id="category-data">([^<]*)<\/script>/)[1];
  assert.equal(JSON.parse(encoded)[0].name,'Root<script>');
});

const settle = () => new Promise(resolve => setImmediate(resolve));
function findDropLink(node, id) {
  if (node.dataset?.categoryDropId === id) return node;
  for (const child of node.children || []) { const found = findDropLink(child, id); if (found) return found; }
  return null;
}
function dragData() {
  return { types:['application/x-artifacty-artifacts'], data:{}, setData(type,value){this.data[type]=value;}, getData(type){return this.data[type];} };
}
function membershipFetcher(calls, { categories, preferences }) {
  return async (url, options) => {
    calls.push({url,options});
    if (url === '/api/categories') return {ok:true,json:async()=>({categories,preferences})};
    const body = JSON.parse(options.body);
    return {ok:true,json:async()=>({results:body.changes.map(change=>({...change,wasPresent:!change.present,changed:true})),undo:body.changes.map(change=>({...change,present:!change.present})),changedCount:body.changes.length})};
  };
}
const twoCategories = [{id:'c',name:'Research',scope:'personal'},{id:'d',name:'Drafts',scope:'personal'}];

test('a category-filtered list moves dropped rows by default, copies with Ctrl on Windows, and undo restores them', async () => {
  const { enhanceCategoryNavigation } = await import('../src/client/categories.js');
  const {document,navigations,row} = navigationFixture('c');
  const calls = [];
  await enhanceCategoryNavigation(document, membershipFetcher(calls, {categories:twoCategories, preferences:{categoryDragDefault:'move'}}), null, {platform:'Win32'});
  const link = findDropLink(navigations[0].fields['[data-category-tree]'], 'd');
  const own = findDropLink(navigations[0].fields['[data-category-tree]'], 'c');
  const status = () => navigations[0].fields['[data-category-nav-status]'].textContent;

  const dataTransfer = dragData();
  row.listeners.dragstart({dataTransfer,target:row});
  assert.equal(dataTransfer.effectAllowed,'copyMove');
  let prevented = false;
  own.listeners.dragover({dataTransfer,preventDefault(){prevented=true;}});
  assert.equal(prevented,false,'the filtering category is not a drop target');
  link.listeners.dragover({dataTransfer,ctrlKey:false,preventDefault(){prevented=true;}});
  assert.equal(prevented,true);
  assert.equal(dataTransfer.dropEffect,'move');
  assert.equal(status(),'Move to Drafts · hold Ctrl to copy');
  link.listeners.dragover({dataTransfer,ctrlKey:true,preventDefault(){}});
  assert.equal(dataTransfer.dropEffect,'copy');
  assert.equal(status(),'Copy to Drafts · hold Ctrl to move');

  link.listeners.drop({dataTransfer,ctrlKey:false,preventDefault(){}});
  await settle(); await settle();
  const post = calls.at(-1);
  assert.equal(post.url,'/api/category-memberships');
  assert.equal(post.options.method,'POST');
  assert.deepEqual(JSON.parse(post.options.body).changes,[{categoryId:'c',artifactId:'a',present:false},{categoryId:'d',artifactId:'a',present:true}]);
  assert.equal(row.hidden,true,'moved rows leave the filtered list');
  for (const nav of navigations) {
    assert.equal(nav.fields['[data-category-nav-status]'].textContent,'Moved 1 to Drafts');
    assert.equal(nav.fields['[data-category-undo]'].hidden,false);
  }
  await navigations[1].fields['[data-category-undo]'].listeners.click();
  assert.deepEqual(JSON.parse(calls.at(-1).options.body).changes,[{categoryId:'c',artifactId:'a',present:true},{categoryId:'d',artifactId:'a',present:false}]);
  assert.equal(row.hidden,false);
  assert.equal(status(),'Change undone');
  for (const nav of navigations) assert.equal(nav.fields['[data-category-undo]'].hidden,true);

  row.listeners.dragstart({dataTransfer,target:row});
  link.listeners.drop({dataTransfer,ctrlKey:true,preventDefault(){}});
  await settle(); await settle();
  assert.deepEqual(JSON.parse(calls.at(-1).options.body).changes,[{categoryId:'d',artifactId:'a',present:true}]);
  assert.equal(row.hidden,false,'copied rows stay in the filtered list');
  assert.equal(status(),'Copied 1 to Drafts');
  row.listeners.dragend();
});

test('a copy default with Option on macOS moves; Ctrl on macOS does not', async () => {
  const { enhanceCategoryNavigation } = await import('../src/client/categories.js');
  const {document,navigations,row} = navigationFixture('c');
  const calls = [];
  await enhanceCategoryNavigation(document, membershipFetcher(calls, {categories:twoCategories, preferences:{categoryDragDefault:'copy'}}), null, {platform:'MacIntel'});
  const link = findDropLink(navigations[0].fields['[data-category-tree]'], 'd');
  const dataTransfer = dragData();
  row.listeners.dragstart({dataTransfer,target:row});
  link.listeners.dragover({dataTransfer,ctrlKey:true,preventDefault(){}});
  assert.equal(dataTransfer.dropEffect,'copy');
  assert.equal(navigations[0].fields['[data-category-nav-status]'].textContent,'Copy to Drafts · hold ⌥ to move');
  link.listeners.drop({dataTransfer,altKey:true,preventDefault(){}});
  await settle(); await settle();
  assert.equal(JSON.parse(calls.at(-1).options.body).changes.length,2);
  assert.equal(row.hidden,true);
});

test('a read-only filtering category only copies, and unfiltered drops still add', async () => {
  const { enhanceCategoryNavigation } = await import('../src/client/categories.js');
  const readonly = navigationFixture('c');
  const calls = [];
  await enhanceCategoryNavigation(readonly.document, membershipFetcher(calls, {categories:[{...twoCategories[0],canWrite:false},twoCategories[1]], preferences:{categoryDragDefault:'move'}}), null, {platform:'Win32'});
  const target = findDropLink(readonly.navigations[0].fields['[data-category-tree]'], 'd');
  const dataTransfer = dragData();
  readonly.row.listeners.dragstart({dataTransfer,target:readonly.row});
  target.listeners.drop({dataTransfer,preventDefault(){}});
  await settle(); await settle();
  assert.deepEqual(JSON.parse(calls.at(-1).options.body).changes,[{categoryId:'d',artifactId:'a',present:true}]);
  assert.equal(readonly.row.hidden,false);

  const unfiltered = navigationFixture('');
  const plain = [];
  await enhanceCategoryNavigation(unfiltered.document, async (url, options) => { plain.push({url,options}); return {ok:true,json:async()=>url==='/api/categories'?{categories:twoCategories,preferences:{categoryDragDefault:'move'}}:{changed:true}}; }, null, {platform:'Win32'});
  const link = findDropLink(unfiltered.navigations[0].fields['[data-category-tree]'], 'd');
  const transfer = dragData();
  unfiltered.row.listeners.dragstart({dataTransfer:transfer,target:unfiltered.row});
  assert.equal(transfer.effectAllowed,'copy');
  link.listeners.dragover({dataTransfer:transfer,ctrlKey:true,preventDefault(){}});
  assert.equal(transfer.dropEffect,'copy');
  link.listeners.drop({dataTransfer:transfer,ctrlKey:true,preventDefault(){}});
  await settle(); await settle();
  assert.deepEqual([plain.at(-1).url,plain.at(-1).options.method],['/api/categories/d/artifacts/a','PUT']);
});

test('the built tree is saved per user in sessionStorage so the next page can paint it before the API answers', async () => {
  const { enhanceCategoryNavigation, CATEGORY_TREE_SNAPSHOT_PREFIX } = await import('../src/client/categories.js');
  const { document, navigations } = navigationFixture();
  navigations[0].fields['[data-category-tree]'].innerHTML = '<details>tree</details>';
  const saved = new Map();
  const session = { setItem: (key, value) => saved.set(key, value), getItem: (key) => saved.get(key) ?? null };
  await enhanceCategoryNavigation(document, async () => ({ ok: true, json: async () => ({ categories: [{ id: 'c', name: 'Research', scope: 'personal' }] }) }), null, { sessionStorage: session });
  assert.equal(CATEGORY_TREE_SNAPSHOT_PREFIX, 'artifacty.category-tree-html.');
  assert.equal(saved.get('artifacty.category-tree-html.u'), '<details>tree</details>');
});

test('blocked sessionStorage does not stop the sidebar tree', async () => {
  const { enhanceCategoryNavigation } = await import('../src/client/categories.js');
  const { document, navigations } = navigationFixture();
  navigations[0].fields['[data-category-tree]'].innerHTML = '<p></p>';
  const session = { setItem() { throw new Error('QuotaExceededError'); } };
  await enhanceCategoryNavigation(document, async () => ({ ok: true, json: async () => ({ categories: [{ id: 'c', name: 'Research', scope: 'personal' }] }) }), null, { sessionStorage: session });
  assert.ok(navigations.every((nav) => nav.fields['[data-category-tree]'].children.length > 0));
});
