$(window).on('scroll', function () {
  var line = $(window).scrollTop() + $(window).height() * 0.8;
  $('.shop').each(function () { if ($(this).offset().top < line) $(this).addClass('show'); });
});
$(window).trigger('scroll');
