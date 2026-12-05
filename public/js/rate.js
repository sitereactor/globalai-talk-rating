// Progressive enhancement for the rating form: number keys 1-5 pick a rating.
(function () {
  'use strict';
  var form = document.getElementById('rating-form');
  if (!form) return;

  document.addEventListener('keydown', function (e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    var tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' && e.target.type !== 'radio') return;
    if (tag === 'TEXTAREA') return;
    if (/^[1-5]$/.test(e.key)) {
      var input = form.querySelector('input[name="score"][value="' + e.key + '"]');
      if (input) {
        input.checked = true;
        input.focus();
        e.preventDefault();
      }
    }
  });

  // Prevent double submits
  form.addEventListener('submit', function () {
    setTimeout(function () {
      form.querySelectorAll('button').forEach(function (b) { b.disabled = true; });
    }, 0);
  });
})();
