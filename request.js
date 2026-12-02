
document.addEventListener('DOMContentLoaded', function () {

  // BACKWARD ARROW - RETURN TO SHOPKEEPER DASHBOARD
  const backBtn = document.getElementById('backBtn');

  backBtn.addEventListener('click', function () {

    window.location.href = 'shop.html';

  });


  // FORWARD ARROW
  const forwardBtn = document.getElementById('forwardBtn');

  forwardBtn.addEventListener('click', function () {

    window.history.forward();

  });


  // CONTINUE TO PRINT
  const continueBtn = document.getElementById('continuePrintBtn');

  continueBtn.addEventListener('click', function () {

    if (continueBtn.disabled) {
      return;
    }

    continueBtn.disabled = true;

    continueBtn.innerHTML =
      'Print Request Initiated ✓';

    continueBtn.classList.add('printing');

    alert(
      'Print request initiated successfully!\n\n' +
      'Complete the printing process. After printing, ' +
      'return to the dashboard and click Mark as Ready.'
    );

  });

});
