async function loadPaginatedData(baseUrl, page) {
  const res = await fetch(`${baseUrl}?page=${page}`, {
    headers: { "Accept": "application/json" }
  });
  const data = await res.json();

  const target = document.querySelector(`[data-pagination-target="${baseUrl}"]`);

  if (target && data.data) {
    target.innerHTML = data.data.map(row => `
      <tr>${Object.values(row).map(val => `<td>${val}</td>`).join('')}</tr>
    `).join("");
  }

  const pagination = document.querySelector(".pagination");
  if (pagination) {
    pagination.querySelector("span").innerText = `Page ${data.currentPage} of ${data.totalPages}`;
    pagination.querySelector(".prevBtn").disabled = data.currentPage === 1;
    pagination.querySelector(".nextBtn").disabled = data.currentPage === data.totalPages;
    pagination.querySelector(".prevBtn").setAttribute("onclick", `loadPaginatedData('${baseUrl}', ${data.currentPage - 1})`);
    pagination.querySelector(".nextBtn").setAttribute("onclick", `loadPaginatedData('${baseUrl}', ${data.currentPage + 1})`);
  }
}
