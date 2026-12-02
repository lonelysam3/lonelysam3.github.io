/* ==========================================================================
   fastsearch.js — 覆盖主题同名资源
   --------------------------------------------------------------------------
   Hugo 的资源查找优先根目录 assets/，其次才是主题的 assets/。
   把本文件放在这里即可完整替换主题实现，无需对主题做任何字符串打补丁。

   相对主题原版（themes/PaperMod/assets/js/fastsearch.js）的两处必要修改：

   1. 索引路径
      原版写死为相对路径 "../index.json"：
        首页   /            → /index.json         正常
        文章页 /posts/xxx/   → /posts/index.json  404
      这正是该搜索框原本只能用于首页的根因。本站在全站顶栏常驻搜索框，
      必须改成与域名无关、且正确指向站点根的地址。

   2. 加载时机
      原版用 window.onload 触发索引加载。该事件要等【所有】子资源就绪才触发，
      而本站文章页嵌有 giscus 第三方 iframe；当它加载缓慢或被网络阻断时，
      document.readyState 会长期停在 interactive，window.onload 始终不触发，
      fuse 实例永远不会建立——搜索框看起来正常却完全没有反应。
      改用 DOMContentLoaded，DOM 就绪即加载索引，不再被第三方资源拖住。

   其余逻辑（键盘导航、结果渲染、清空按钮）与主题保持一致。

   【维护提示】主题升级后如需同步上游改动，对照
   themes/PaperMod/assets/js/fastsearch.js 手动合并本文件即可。
   ========================================================================== */

import * as params from '@params';

let fuse; // holds our search engine
let resList = document.getElementById('searchResults');
let sInput = document.getElementById('searchInput');
let first, last, current_elem = null
let resultsAvailable = false;

/* 加载搜索索引。
   站点根路径写法：absolute 由 Hugo 注入会有域名绑定问题，纯相对路径在
   子页面会解析错，因此统一用「以 / 开头」的站点根地址。 */
function loadSearchIndex() {
    let xhr = new XMLHttpRequest();
    xhr.onreadystatechange = function () {
        if (xhr.readyState === 4) {
            if (xhr.status === 200) {
                let data = JSON.parse(xhr.responseText);
                if (data) {
                    // fuse.js options; check fuse.js website for details
                    let options = {
                        distance: 100,
                        threshold: 0.4,
                        ignoreLocation: true,
                        keys: [
                            'title',
                            'permalink',
                            'summary',
                            'content'
                        ]
                    };
                    if (params.fuseOpts) {
                        options = {
                            isCaseSensitive: params.fuseOpts.iscasesensitive ?? false,
                            includeScore: params.fuseOpts.includescore ?? false,
                            includeMatches: params.fuseOpts.includematches ?? false,
                            minMatchCharLength: params.fuseOpts.minmatchcharlength ?? 1,
                            shouldSort: params.fuseOpts.shouldsort ?? true,
                            findAllMatches: params.fuseOpts.findallmatches ?? false,
                            keys: params.fuseOpts.keys ?? ['title', 'permalink', 'summary', 'content'],
                            location: params.fuseOpts.location ?? 0,
                            threshold: params.fuseOpts.threshold ?? 0.4,
                            distance: params.fuseOpts.distance ?? 100,
                            ignoreLocation: params.fuseOpts.ignorelocation ?? true
                        }
                    }
                    fuse = new Fuse(data, options); // build the index from the json file
                }
            } else {
                console.log(xhr.responseText);
            }
        }
    };
    const indexURL = (params && params.indexURL) ? params.indexURL : '/index.json';
    xhr.open('GET', indexURL);
    xhr.send();
}

/* 用 DOMContentLoaded 而非 window.onload：
   window.onload 会被 giscus 等第三方 iframe 拖住甚至永不触发。 */
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', loadSearchIndex);
} else {
    // 脚本以 defer 加载时 DOM 可能已就绪，直接执行
    loadSearchIndex();
}

function activeToggle(ae) {
    document.querySelectorAll('.focus').forEach(function (element) {
        // rm focus class
        element.classList.remove("focus")
    });
    if (ae) {
        ae.focus()
        document.activeElement = current_elem = ae;
        ae.parentElement.classList.add("focus")
    } else {
        document.activeElement.parentElement.classList.add("focus")
    }
}

function reset() {
    resultsAvailable = false;
    resList.innerHTML = sInput.value = ''; // clear inputbox and searchResults
    sInput.focus(); // shift focus to input box
}

/* 搜索框可能不存在（例如后续改版移除顶栏搜索），这里做存在性保护，
   避免整个脚本因访问 null 而中断。 */
if (sInput) {
    // execute search as each character is typed
    sInput.onkeyup = function (e) {
        // run a search query (for "term") every time a letter is typed
        // in the search box
        if (fuse) {
            let results;
            if (params.fuseOpts) {
                results = fuse.search(this.value.trim(), { limit: params.fuseOpts.limit }); // the actual query being run using fuse.js along with options
            } else {
                results = fuse.search(this.value.trim()); // the actual query being run using fuse.js
            }
            if (results.length !== 0) {
                // build our html if result exists
                let resultSet = ''; // our results bucket

                for (let item in results) {
                    const it = results[item].item;
                    const hit = results[item].matches;
                    // 标题按 Fuse 返回的匹配区间高亮；无匹配信息时原样输出
                    const titleHtml = highlightField(it.title, hit, 'title');
                    const cat = (it.categories && it.categories.length) ? it.categories[0] : '';
                    resultSet += '<li>' +
                        '<a href="' + it.permalink + '" aria-label="' + escapeHtml(it.title) + '">' +
                        '<span class="sr-title">' + titleHtml + '</span>' +
                        (cat ? '<span class="sr-cat">' + escapeHtml(cat) + '</span>' : '') +
                        '</a></li>';
                }

                /* 【下拉底部的「查看全部结果」】
                   顶部下拉最宽只有 26rem（416px），放不下分类/标签/年份筛选，
                   所以筛选留在 /search/ 页。但两处不能彼此不通——否则读者
                   根本不知道还有个能筛的搜索页。这里补一条带关键词的跳转，
                   顺带把「结果只有前 N 条」这件事显式化。

                   last 指向这条底栏，键盘 ↓ 才能走到它；↑ 则回到最后一条结果。 */
                const more = params.searchPage;
                if (more && more.url) {
                    const q = this.value.trim();
                    const href = more.url.replace(/\/$/, '/') +
                        (q ? '?q=' + encodeURIComponent(q) : '');
                    resultSet += '<li class="sr-all"><a href="' + href + '">' +
                        escapeHtml(more.label) + '</a></li>';
                }

                resList.innerHTML = resultSet;
                resultsAvailable = true;
                first = resList.firstChild;
                last = resList.lastChild;
            } else {
                resultsAvailable = false;
                resList.innerHTML = '';
            }
        }
    }

    sInput.addEventListener('search', function (e) {
        // clicked on x
        if (!this.value) reset()
    })
}

/* --------------------------------------------------------------------------
   HTML 转义。
   标题来自文章 front matter，直接拼进 innerHTML 会让标题里的 < > & 破坏
   结构，必须先转义。
   -------------------------------------------------------------------------- */
function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
}

/* --------------------------------------------------------------------------
   按 Fuse 的匹配区间给字段加 <mark> 高亮。
   要点：
   · 转义与插标记同时进行——先按区间切分原文，逐段转义后再包 <mark>，
     这样标题里的 & 之类不会破坏高亮结构。
   · mergeRanges 合并重叠/相邻区间：开启 includeMatches 后同一字符可能被
     多个 key 命中，区间会重叠，不合并会产出嵌套的 <mark>。
   -------------------------------------------------------------------------- */
function mergeRanges(ranges) {
    if (!ranges || !ranges.length) return [];
    const sorted = ranges.slice().sort(function (a, b) { return a[0] - b[0]; });
    const out = [sorted[0].slice()];
    for (let i = 1; i < sorted.length; i++) {
        const last = out[out.length - 1];
        if (sorted[i][0] <= last[1] + 1) {
            last[1] = Math.max(last[1], sorted[i][1]);
        } else {
            out.push(sorted[i].slice());
        }
    }
    return out;
}

function highlightField(text, matches, key) {
    text = String(text == null ? '' : text);
    if (!matches) return escapeHtml(text);

    let ranges = [];
    matches.forEach(function (m) {
        if (m.key === key && m.indices) ranges = ranges.concat(m.indices);
    });
    ranges = mergeRanges(ranges);
    if (!ranges.length) return escapeHtml(text);

    let out = '';
    let cursor = 0;
    ranges.forEach(function (r) {
        const start = Math.max(0, r[0]);
        const end = Math.min(text.length - 1, r[1]);
        if (start > cursor) out += escapeHtml(text.slice(cursor, start));
        out += '<mark>' + escapeHtml(text.slice(start, end + 1)) + '</mark>';
        cursor = end + 1;
    });
    if (cursor < text.length) out += escapeHtml(text.slice(cursor));
    return out;
}

// kb bindings
document.onkeydown = function (e) {
    let key = e.key;
    let ae = document.activeElement;

    let box = document.getElementById("searchbox");
    if (!box || !sInput) { return }
    let inbox = box.contains(ae)

    if (ae === sInput) {
        let elements = document.getElementsByClassName('focus');
        while (elements.length > 0) {
            elements[0].classList.remove('focus');
        }
    } else if (current_elem) ae = current_elem;

    if (key === "Escape") {
        reset()
    } else if (!resultsAvailable || !inbox) {
        return
    } else if (key === "ArrowDown") {
        e.preventDefault();
        if (ae == sInput) {
            // if the currently focused element is the search input, focus the <a> of first <li>
            activeToggle(resList.firstChild.lastChild);
        } else if (ae.parentElement != last) {
            // if the currently focused element's parent is last, do nothing
            // otherwise select the next search result
            activeToggle(ae.parentElement.nextSibling.lastChild);
        }
    } else if (key === "ArrowUp") {
        e.preventDefault();
        if (ae.parentElement == first) {
            // if the currently focused element is first item, go to input box
            activeToggle(sInput);
        } else if (ae != sInput) {
            // if the currently focused element is input box, do nothing
            // otherwise select the previous search result
            activeToggle(ae.parentElement.previousSibling.lastChild);
        }
    } else if (key === "ArrowRight") {
        ae.click(); // click on active link
    }
}
