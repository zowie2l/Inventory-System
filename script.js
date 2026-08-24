(function(){
  "use strict";

  // ---------- category catalogue (the "aisle sign" system) ----------
  const CATEGORIES = [
    { key:"dairy",      label:"Dairy",                 emoji:"🥛", color:"#2F5FA8", soft:"#DCE6F5" },
    { key:"frozen",      label:"Frozen Food",           emoji:"❄️", color:"#1C7A8C", soft:"#D7EEF1" },
    { key:"vegetables",  label:"Vegetables",             emoji:"🥦", color:"#3F7D3F", soft:"#DCEEDC" },
    { key:"fruits",      label:"Fruits",                 emoji:"🍎", color:"#C1552A", soft:"#F5DFCF" },
    { key:"meat",        label:"Meat & Poultry",         emoji:"🍗", color:"#A03A3A", soft:"#F3D9D9" },
    { key:"bakery",      label:"Bakery",                 emoji:"🍞", color:"#B5842A", soft:"#F3E3C4" },
    { key:"beverages",   label:"Beverages",              emoji:"🧃", color:"#6E4E9E", soft:"#E4DCF1" },
    { key:"pantry",      label:"Pantry & Dry Goods",     emoji:"🥫", color:"#7C5C36", soft:"#EADFCB" },
    { key:"household",   label:"Household & Cleaning",   emoji:"🧽", color:"#55666D", soft:"#DEE6E8" },
    { key:"other",       label:"Other",                   emoji:"📦", color:"#6B6459", soft:"#E7E2D6" },
  ];
  const catByKey = Object.fromEntries(CATEGORIES.map(c => [c.key, c]));

  let products = [];       // {id,name,category,stock,threshold,updatedAt,image}
  let transactions = [];   // {id,productId,productName,category,delta,type,note,timestamp,resultingStock}
  let selectedMonth = null;
  let searchTerm = "";
  let sortState = { key: "name", dir: 1 };
  let movementType = "in";
  let pendingImage = null;   // dataURL for the entry currently being logged
  let currentView = "dashboard"; // dashboard | products | category
  let currentCategoryKey = null;

  const $ = (sel) => document.querySelector(sel);

  // ---------- storage helpers ----------
  async function loadKey(key){
    try{
      const res = await window.storage.get(key, false);
      return res && res.value ? JSON.parse(res.value) : [];
    }catch(e){ return []; }
  }
  async function saveKey(key, value){
    try{ await window.storage.set(key, JSON.stringify(value), false); }
    catch(e){ console.error("Could not save", key, e); }
  }

  function uid(){ return Date.now().toString(36) + Math.random().toString(36).slice(2,8); }

  function monthKeyOf(ts){
    const d = new Date(ts);
    return d.getFullYear() + "-" + String(d.getMonth()+1).padStart(2,"0");
  }
  function monthLabel(key){
    const [y,m] = key.split("-").map(Number);
    return new Date(y, m-1, 1).toLocaleDateString(undefined,{month:"long", year:"numeric"});
  }
  function formatDateTime(ts){
    const d = new Date(ts);
    return d.toLocaleDateString(undefined,{month:"short", day:"numeric"}) + "\n" +
           d.toLocaleTimeString(undefined,{hour:"numeric", minute:"2-digit"});
  }
  function formatUpdated(ts){
    const d = new Date(ts);
    return d.toLocaleDateString(undefined,{month:"short", day:"numeric", year:"numeric"});
  }
  function escapeHtml(str){
    return String(str).replace(/[&<>"']/g, m => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[m]));
  }
  function initials(name){
    return (name.trim()[0] || "?").toUpperCase();
  }

  // ---------- image handling ----------
  function compressImage(file, maxDim, quality){
    maxDim = maxDim || 480; quality = quality || 0.72;
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
          let { width, height } = img;
          if(width > height){ if(width > maxDim){ height = height*(maxDim/width); width = maxDim; } }
          else { if(height > maxDim){ width = width*(maxDim/height); height = maxDim; } }
          const canvas = document.createElement("canvas");
          canvas.width = Math.round(width); canvas.height = Math.round(height);
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL("image/jpeg", quality));
        };
        img.onerror = () => reject(new Error("Could not read image"));
        img.src = e.target.result;
      };
      reader.onerror = () => reject(new Error("Could not read file"));
      reader.readAsDataURL(file);
    });
  }

  function setImagePreview(dataUrl){
    const preview = $("#imagePreview");
    const removeBtn = $("#removeImageBtn");
    pendingImage = dataUrl;
    if(dataUrl){
      preview.innerHTML = `<img src="${dataUrl}" alt="">`;
      preview.classList.add("has-image");
      removeBtn.hidden = false;
    } else {
      preview.innerHTML = `<span class="upload-icon">📷</span><span class="upload-text">Add photo</span>`;
      preview.classList.remove("has-image");
      removeBtn.hidden = true;
    }
  }

  // ---------- category select ----------
  function populateCategorySelect(){
    $("#categorySelect").innerHTML = CATEGORIES.map(c =>
      `<option value="${c.key}">${c.emoji} ${c.label}</option>`
    ).join("");
  }

  function catChip(catKey){
    const c = catByKey[catKey] || catByKey.other;
    return `<span class="cat-chip" style="background:${c.soft};color:${c.color}">${c.emoji} ${c.label}</span>`;
  }

  // ---------- month selector ----------
  function populateMonthSelector(){
    const sel = $("#monthSelect");
    const keys = new Set();
    const now = new Date();
    keys.add(now.getFullYear() + "-" + String(now.getMonth()+1).padStart(2,"0"));
    transactions.forEach(t => keys.add(monthKeyOf(t.timestamp)));
    const sorted = Array.from(keys).sort().reverse();
    if(!selectedMonth || !sorted.includes(selectedMonth)) selectedMonth = sorted[0];
    sel.innerHTML = sorted.map(k => `<option value="${k}" ${k===selectedMonth?"selected":""}>${monthLabel(k)}</option>`).join("");
    sel.onchange = () => { selectedMonth = sel.value; renderStats(); };
  }

  // ---------- stats ----------
  function renderStats(){
    const monthTx = transactions.filter(t => monthKeyOf(t.timestamp) === selectedMonth);
    const totalIn = monthTx.filter(t => t.type==="in").reduce((s,t)=>s+t.delta,0);
    const totalOut = monthTx.filter(t => t.type==="out").reduce((s,t)=>s+Math.abs(t.delta),0);
    const net = totalIn - totalOut;
    const totalStock = products.reduce((s,p)=>s+p.stock,0);
    const lowCount = products.filter(p => p.stock>0 && p.stock<=p.threshold).length;
    const outCount = products.filter(p => p.stock===0).length;

    const cards = [
      { label:"Products tracked", value: products.length, sub: products.length===0 ? "No products yet" : "in your inventory" },
      { label:"Units in stock", value: totalStock, sub:"across all products" },
      { label:`Net change · ${monthLabel(selectedMonth)}`, value:(net>=0?"+":"")+net, cls: net>=0?"in":"out", sub:"stock in minus stock out" },
      { label:"Stock in this month", value:"+"+totalIn, cls:"in", sub: totalIn===0?"no additions logged":"units added" },
      { label:"Stock out this month", value:"−"+totalOut, cls:"out", sub: totalOut===0?"no removals logged":"units removed" },
      { label:"Low stock alerts", value: lowCount + (outCount?` (+${outCount} out)`:""), cls: (lowCount+outCount)>0 ? "danger":"", sub:"at or below alert level" },
    ];

    $("#statsRow").innerHTML = cards.map(c => `
      <div class="stat-card ${c.cls ? "stat-"+c.cls : ""}">
        <div class="label">${c.label}</div>
        <div class="value ${c.cls||""}">${c.value}</div>
        <div class="sub">${c.sub}</div>
      </div>
    `).join("");
  }

  // ---------- inventory table ----------
  function sortedFilteredProducts(){
    let list = products.filter(p => {
      const term = searchTerm.trim().toLowerCase();
      if(!term) return true;
      const catLabel = (catByKey[p.category]||catByKey.other).label.toLowerCase();
      return p.name.toLowerCase().includes(term) || catLabel.includes(term);
    });
    const { key, dir } = sortState;
    list.sort((a,b) => {
      let av = a[key], bv = b[key];
      if(typeof av === "string") { av = av.toLowerCase(); bv = bv.toLowerCase(); }
      if(av < bv) return -1*dir;
      if(av > bv) return 1*dir;
      return 0;
    });
    return list;
  }

  function statusFor(p){
    if(p.stock === 0) return { cls:"status-out", label:"Out of stock" };
    if(p.stock <= p.threshold) return { cls:"status-low", label:"Low stock" };
    return { cls:"status-ok", label:"In stock" };
  }
  function arrowFor(key){
    if(sortState.key !== key) return "";
    return sortState.dir === 1 ? "▲" : "▼";
  }
  function photoHtml(p, size){
    if(p.image) return `<img class="row-photo" style="width:${size}px;height:${size}px" src="${p.image}" alt="">`;
    return `<span class="row-photo" style="width:${size}px;height:${size}px">${initials(p.name)}</span>`;
  }

  function renderTable(){
    const wrap = $("#inventoryTableWrap");
    if(products.length === 0){
      wrap.innerHTML = `
        <div class="empty-state">
          <p>Nothing logged yet. Log your first stock entry, or explore with sample data.</p>
          <button class="link-btn" id="sampleBtn" type="button">Load sample inventory</button>
        </div>`;
      $("#sampleBtn").onclick = loadSampleData;
      return;
    }

    const list = sortedFilteredProducts();
    const cols = [
      ["name","Product"], ["category","Genre"], ["stock","On hand"],
      ["threshold","Alert at"], ["status",""], ["updatedAt","Updated"]
    ];

    let rows = list.map(p => {
      const st = statusFor(p);
      return `
        <tr data-id="${p.id}">
          <td><div class="name-cell">${photoHtml(p,34)}<span class="prod-name">${escapeHtml(p.name)}</span></div></td>
          <td>${catChip(p.category)}</td>
          <td class="qty-mono">${p.stock}</td>
          <td><input type="number" min="0" class="threshold-input" value="${p.threshold}" data-id="${p.id}" aria-label="Alert threshold for ${escapeHtml(p.name)}"></td>
          <td><span class="status-badge ${st.cls}">${st.label}</span></td>
          <td class="row-updated">${formatUpdated(p.updatedAt)}</td>
          <td><button class="icon-btn" data-id="${p.id}" title="Delete product" aria-label="Delete ${escapeHtml(p.name)}">✕</button></td>
        </tr>`;
    }).join("");

    if(list.length === 0){
      rows = `<tr><td colspan="7"><div class="empty-state"><p>No products match “${escapeHtml(searchTerm)}”.</p></div></td></tr>`;
    }

    wrap.innerHTML = `
      <table>
        <thead>
          <tr>
            ${cols.map(([key,label]) => label ? `<th data-key="${key}">${label} <span class="arrow">${arrowFor(key)}</span></th>` : `<th></th>`).join("")}
            <th></th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>`;

    wrap.querySelectorAll("thead th[data-key]").forEach(th => {
      th.addEventListener("click", () => {
        const key = th.dataset.key;
        if(sortState.key === key) sortState.dir *= -1;
        else sortState = { key, dir: 1 };
        renderTable();
      });
    });

    wrap.querySelectorAll(".threshold-input").forEach(inp => {
      inp.addEventListener("change", async () => {
        const id = inp.dataset.id;
        const val = Math.max(0, parseInt(inp.value,10) || 0);
        const p = products.find(x => x.id === id);
        if(p){ p.threshold = val; await saveKey("products", products); renderTable(); renderStats(); }
      });
    });

    wrap.querySelectorAll(".icon-btn").forEach(btn => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.id;
        const p = products.find(x => x.id === id);
        if(!p) return;
        if(!confirm(`Delete "${p.name}" and its history? This can't be undone.`)) return;
        products = products.filter(x => x.id !== id);
        transactions = transactions.filter(t => t.productId !== id);
        await Promise.all([saveKey("products", products), saveKey("transactions", transactions)]);
        populateMonthSelector();
        renderAll();
      });
    });
  }

  // ---------- ledger ----------
  function renderLedger(){
    const wrap = $("#ledgerWrap");
    if(transactions.length === 0){
      wrap.innerHTML = `<div class="empty-state"><p>No activity yet. Entries you log will show up here as a running ledger.</p></div>`;
      return;
    }
    const recent = [...transactions].sort((a,b) => b.timestamp - a.timestamp).slice(0, 15);
    wrap.innerHTML = `<div class="ledger">` + recent.map(t => {
      const [d1,d2] = formatDateTime(t.timestamp).split("\n");
      const p = products.find(x => x.id === t.productId);
      const photo = p ? photoHtml(p,30) : `<span class="ledger-photo">${initials(t.productName)}</span>`;
      return `
        <div class="ledger-entry ${t.type}">
          <div class="ledger-time">${d1}<br>${d2}</div>
          <div class="ledger-main">
            ${photo.replace('class="row-photo"','class="ledger-photo"')}
            <div class="ledger-main-text">
              <div class="lp-name">${escapeHtml(t.productName)}</div>
              <div class="lp-note">${t.note ? escapeHtml(t.note) : (catByKey[t.category]||catByKey.other).label}</div>
            </div>
          </div>
          <div class="ledger-delta ${t.type}">${t.type==="in"?"+":"−"}${Math.abs(t.delta)}</div>
          <div class="ledger-balance"><span>Balance</span>${t.resultingStock}</div>
          <button class="icon-btn" data-id="${t.id}" title="Undo this entry" aria-label="Undo entry">↺</button>
        </div>`;
    }).join("") + `</div>`;

    wrap.querySelectorAll(".icon-btn").forEach(btn => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.id;
        const tx = transactions.find(t => t.id === id);
        if(!tx) return;
        if(!confirm(`Undo this entry? "${tx.productName}" will be adjusted back by ${tx.type==="in"?"-":"+"}${Math.abs(tx.delta)}.`)) return;
        const p = products.find(x => x.id === tx.productId);
        if(p){ p.stock = Math.max(0, p.stock - tx.delta); p.updatedAt = Date.now(); }
        transactions = transactions.filter(t => t.id !== id);
        await Promise.all([saveKey("products", products), saveKey("transactions", transactions)]);
        populateMonthSelector();
        renderAll();
      });
    });
  }

  // ---------- Products view: category grid ----------
  function renderCategoryGrid(){
    const grid = $("#categoryGrid");
    if(products.length === 0){
      grid.innerHTML = `<div class="empty-state"><p>No products yet. Log a stock entry from the Dashboard to see genres fill up here.</p></div>`;
      return;
    }
    grid.innerHTML = CATEGORIES.map(c => {
      const items = products.filter(p => p.category === c.key);
      const low = items.filter(p => p.stock <= p.threshold).length;
      return `
        <button type="button" class="category-card" style="--cat-color:${c.color}" data-key="${c.key}">
          <span class="cat-emoji">${c.emoji}</span>
          <div class="cat-name">${c.label}</div>
          <div class="cat-count">${items.length} product${items.length===1?"":"s"}</div>
          ${low>0 ? `<div class="cat-low">${low} low on stock</div>` : ``}
        </button>`;
    }).join("");

    grid.querySelectorAll(".category-card").forEach(btn => {
      btn.addEventListener("click", () => {
        currentCategoryKey = btn.dataset.key;
        setView("category");
      });
    });
  }

  // ---------- Category view: product grid ----------
  function renderCategoryProducts(){
    const c = catByKey[currentCategoryKey] || catByKey.other;
    $("#categoryTitle").textContent = `${c.emoji} ${c.label}`;
    const items = products.filter(p => p.category === currentCategoryKey);
    const gridEl = $("#productGrid");
    if(items.length === 0){
      gridEl.innerHTML = `<div class="empty-state"><p>No products in ${c.label} yet. Add one from the Dashboard and choose this genre.</p></div>`;
      return;
    }
    gridEl.innerHTML = items.map(p => {
      const st = statusFor(p);
      const photo = p.image
        ? `<img class="photo" src="${p.image}" alt="">`
        : `<div class="photo">${initials(p.name)}</div>`;
      return `
        <button type="button" class="product-card" data-name="${escapeHtml(p.name)}">
          ${photo}
          <div class="pc-body">
            <div class="pc-name">${escapeHtml(p.name)}</div>
            <div class="pc-meta">
              <span class="pc-stock">${p.stock}</span>
              <span class="status-badge ${st.cls}">${st.label}</span>
            </div>
          </div>
        </button>`;
    }).join("");

    gridEl.querySelectorAll(".product-card").forEach(btn => {
      btn.addEventListener("click", () => selectProductForEntry(btn.dataset.name));
    });
  }

  function selectProductForEntry(name){
    setView("dashboard");
    const input = $("#productName");
    input.value = name;
    input.dispatchEvent(new Event("change"));
    setTimeout(() => { $("#qty").focus(); input.scrollIntoView({behavior:"smooth", block:"center"}); }, 60);
  }

  // ---------- view switching ----------
  function setView(view){
    currentView = view;
    $("#dashboardView").hidden = view !== "dashboard";
    $("#productsView").hidden = view !== "products";
    $("#categoryView").hidden = view !== "category";
    $("#monthControl").style.display = view === "dashboard" ? "flex" : "none";

    document.querySelectorAll(".nav-tab").forEach(t => {
      const active = (view === "dashboard" && t.dataset.view === "dashboard") ||
                     (view !== "dashboard" && t.dataset.view === "products");
      t.classList.toggle("active", active);
      t.setAttribute("aria-selected", active ? "true":"false");
    });

    if(view === "products") renderCategoryGrid();
    if(view === "category") renderCategoryProducts();
  }

  // ---------- form ----------
  function setMovement(type){
    movementType = type;
    $("#btnIn").setAttribute("aria-pressed", type==="in" ? "true":"false");
    $("#btnOut").setAttribute("aria-pressed", type==="out" ? "true":"false");
  }
  function showMsg(text, isError){
    const el = $("#formMsg");
    el.textContent = text;
    el.className = "form-msg show " + (isError ? "error":"success");
  }
  function hideMsg(){ $("#formMsg").className = "form-msg"; }
  function refreshProductList(){
    $("#productList").innerHTML = products.map(p => `<option value="${escapeHtml(p.name)}">`).join("");
  }

  async function handleSubmit(e){
    e.preventDefault();
    hideMsg();
    const nameRaw = $("#productName").value.trim();
    const qty = parseInt($("#qty").value, 10);
    const categoryKey = $("#categorySelect").value;
    const thresholdVal = $("#threshold").value.trim();
    const note = $("#note").value.trim();

    if(!nameRaw){ showMsg("Enter a product name.", true); return; }
    if(!qty || qty <= 0){ showMsg("Quantity must be a positive number.", true); return; }

    let p = products.find(x => x.name.toLowerCase() === nameRaw.toLowerCase());

    if(!p && movementType === "out"){
      showMsg(`"${nameRaw}" isn't in your inventory yet. Use "Stock In" to add it first.`, true);
      return;
    }

    if(!p){
      p = {
        id: uid(),
        name: nameRaw,
        category: categoryKey || "other",
        stock: 0,
        threshold: thresholdVal ? Math.max(0, parseInt(thresholdVal,10)) : 10,
        updatedAt: Date.now(),
        image: pendingImage || null
      };
      products.push(p);
    } else {
      if(thresholdVal) p.threshold = Math.max(0, parseInt(thresholdVal,10));
      if(categoryKey) p.category = categoryKey;
      if(pendingImage) p.image = pendingImage;
    }

    if(movementType === "out" && qty > p.stock){
      showMsg(`Only ${p.stock} unit(s) of "${p.name}" on hand — can't remove ${qty}.`, true);
      if(products[products.length-1] === p && p.stock === 0 && !transactions.some(t=>t.productId===p.id)){
        products.pop();
      }
      return;
    }

    const delta = movementType === "in" ? qty : -qty;
    p.stock = Math.max(0, p.stock + delta);
    p.updatedAt = Date.now();

    const tx = {
      id: uid(), productId: p.id, productName: p.name, category: p.category,
      delta, type: movementType, note, timestamp: Date.now(), resultingStock: p.stock
    };
    transactions.push(tx);

    await Promise.all([saveKey("products", products), saveKey("transactions", transactions)]);

    showMsg(`Logged: ${movementType==="in"?"+":"−"}${qty} ${p.name} (now ${p.stock}).`, false);
    $("#stockForm").reset();
    setMovement("in");
    setImagePreview(null);
    populateMonthSelector();
    renderAll();
  }

  // ---------- sample data ----------
  async function loadSampleData(){
    const now = Date.now();
    const day = 86400000;
    const sampleProducts = [
      { id: uid(), name:"Fresh Milk 1L", category:"dairy", stock:0, threshold:10, updatedAt: now, image:null },
      { id: uid(), name:"Frozen Peas 500g", category:"frozen", stock:0, threshold:12, updatedAt: now, image:null },
      { id: uid(), name:"Broccoli", category:"vegetables", stock:0, threshold:8, updatedAt: now, image:null },
      { id: uid(), name:"Bananas (bunch)", category:"fruits", stock:0, threshold:6, updatedAt: now, image:null },
      { id: uid(), name:"Chicken Breast 1kg", category:"meat", stock:0, threshold:5, updatedAt: now, image:null },
      { id: uid(), name:"Sourdough Loaf", category:"bakery", stock:0, threshold:4, updatedAt: now, image:null },
    ];
    const moves = [
      [0, 40, "in", "Delivery from dairy supplier", 6],
      [0, -14, "out", "Sold at counter", 3],
      [1, 30, "in", "Restock", 5],
      [1, -9, "out", "Sold at counter", 2],
      [2, 20, "in", "Fresh delivery", 4],
      [2, -6, "out", "Sold at counter", 1],
      [3, 25, "in", "Fresh delivery", 3],
      [3, -8, "out", "Sold at counter", 0],
      [4, 15, "in", "Butcher delivery", 2],
      [5, 12, "in", "Bakery batch", 1],
    ];
    moves.forEach(([idx, delta, type, note, daysAgo]) => {
      const p = sampleProducts[idx];
      p.stock = Math.max(0, p.stock + delta);
      transactions.push({
        id: uid(), productId: p.id, productName: p.name, category: p.category,
        delta, type, note, timestamp: now - daysAgo*day, resultingStock: p.stock
      });
    });
    sampleProducts.forEach(p => p.updatedAt = now);
    products = sampleProducts;
    await Promise.all([saveKey("products", products), saveKey("transactions", transactions)]);
    populateMonthSelector();
    renderAll();
  }

  // ---------- wire up ----------
  function renderAll(){
    renderStats();
    renderTable();
    renderLedger();
    refreshProductList();
    if(currentView === "products") renderCategoryGrid();
    if(currentView === "category") renderCategoryProducts();
  }

  async function init(){
    products = await loadKey("products");
    transactions = await loadKey("transactions");
    // migrate any legacy free-text categories to "other"
    products.forEach(p => { if(!catByKey[p.category]) p.category = "other"; if(p.image === undefined) p.image = null; });

    populateCategorySelect();
    populateMonthSelector();
    renderAll();

    $("#btnIn").addEventListener("click", () => setMovement("in"));
    $("#btnOut").addEventListener("click", () => setMovement("out"));
    $("#stockForm").addEventListener("submit", handleSubmit);
    $("#searchInput").addEventListener("input", (e) => { searchTerm = e.target.value; renderTable(); });

    $("#imagePreview").addEventListener("click", () => $("#imageInput").click());
    $("#imagePreview").addEventListener("keydown", (e) => {
      if(e.key === "Enter" || e.key === " "){ e.preventDefault(); $("#imageInput").click(); }
    });
    $("#imageInput").addEventListener("change", async (e) => {
      const file = e.target.files[0];
      if(!file) return;
      if(!file.type.startsWith("image/")){ showMsg("Please choose an image file.", true); return; }
      try{
        const dataUrl = await compressImage(file);
        setImagePreview(dataUrl);
      }catch(err){ showMsg("Could not load that image — try another one.", true); }
    });
    $("#removeImageBtn").addEventListener("click", () => { setImagePreview(null); $("#imageInput").value = ""; });

    $("#productName").addEventListener("change", () => {
      const nameRaw = $("#productName").value.trim();
      const p = products.find(x => x.name.toLowerCase() === nameRaw.toLowerCase());
      if(p){
        $("#categorySelect").value = p.category;
        $("#threshold").value = p.threshold;
        setImagePreview(p.image || null);
      }
    });

    document.querySelectorAll(".nav-tab").forEach(tab => {
      tab.addEventListener("click", () => {
        if(tab.dataset.view === "dashboard") setView("dashboard");
        else setView("products");
      });
    });
    $("#backToCategories").addEventListener("click", () => setView("products"));

    setView("dashboard");
  }

  init();
})();
