// Interact helper

// %demo height=300

// %% setup
//> using dep sh.almond::widgets:0.1.0
import almond.widgets._

// %% wait=.noUi-handle drag=.noUi-handle:100 pause=500 click=input[type=checkbox] pause=700 drag=.noUi-handle:-60 pause=1600
interact(
  IntSlider(value = 5, max = 20, description = "n"),
  Checkbox(description = "double")
) { (n, double) =>
  if (double) 2 * n else n
}
