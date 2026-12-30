document.addEventListener('submit',event=>{
  const prompt=event.target.dataset.ask;
  if(prompt && !window.confirm(prompt))event.preventDefault();
});
